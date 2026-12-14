import JSON
import SHA

const AI_ENDPOINT = "https://pluto-simple-llm-features.plutojl.deno.net/fix-syntax-error-v1"
const FEATURED_ENDPOINT = "https://featured.plutojl.org/pluto_export.json"
const TIMING_ENDPOINT = "https://julia-loading-times-test.netlify.app/"
const PLUTOLAND_ENDPOINT = "https://pluto.land/n"
const FEEDBACK_ENDPOINT = "https://firestore.googleapis.com/v1/projects/pluto-feedback/databases/(default)/documents/feedback"

function local_response(body; status=200, mime="application/json")
    HTTP.Response(status, ["Content-Type" => mime, "Cache-Control" => "no-store",
        "X-Content-Type-Options" => "nosniff"], body)
end

access_disabled() = local_response(JSON.json((
    error=sprint(showerror, ExternalAccessDisabled("This feature")), documentation=NETWORK_DOCS_URL,
)); status=503)
unavailable() = local_response("""{"error":"The external service is unavailable. Check your connection or try again later."}"""; status=503)
bundled_examples() = local_response("""{"format_version":"2","bundled":true,"notebooks":{}}""")
no_content() = local_response(""; status=204)

# The featured catalog uses third-party image hosts. Only images may leave
# the catalog origin, and the same restriction applies to every redirect.
const FEATURED_IMAGE_HOSTS = (
    "github.com", "user-images.githubusercontent.com", "avatars.githubusercontent.com",
    "raw.githubusercontent.com", "github-production-user-asset-6210df.s3.amazonaws.com",
    "upload.wikimedia.org", "images.unsplash.com", "image2url.com", "www.s-ccs.de",
)

function featured_destination(kind, uri)
    uri.scheme == "https" && isempty(uri.port) && isempty(uri.userinfo) &&
        (uri.host == "featured.plutojl.org" || (kind == :image && uri.host in FEATURED_IMAGE_HOSTS))
end

# The catalog often supplies a GitHub profile instead of an explicit avatar.
function github_avatar(profile)
    profile isa String || return nothing
    m = match(r"^https://github\.com/([a-zA-Z0-9-]+)/?$", profile)
    m === nothing ? nothing : "https://avatars.githubusercontent.com/$(m[1])?s=48"
end

# Only issue asset IDs for paths in the trusted manifest. The browser cannot
# choose a destination, and an ID is usable only in the session that issued it.
function localize_manifest!(data, assets)
    data["format_version"] == "2" || error("Unsupported manifest")
    data["slider_server_url"] = nothing
    function register!(item, key, kind; profile=nothing)
        path = get(item, key, nothing)
        path === nothing && (path = github_avatar(profile))
        path === nothing && return
        # A broken link should affect one item, never the entire welcome page.
        item[key] = kind == :image ? "../thumbnail" : nothing
        path isa String && !isempty(path) || return
        uri = try
            # Exported notebook paths contain literal spaces. Preserve existing
            # escapes, slash separators and image query strings.
            http_endpoint(URIs.resolvereference(FEATURED_ENDPOINT, replace(path, " " => "%20")))
        catch e
            e isa InterruptException && rethrow()
            return
        end
        featured_destination(kind, uri) || return
        id = bytes2hex(SHA.sha256("$kind:$uri"))
        assets[id] = (kind, string(uri))
        item[key] = "asset?id=$id"
    end
    for entry in values(data["notebooks"])
        register!(entry, "statefile_path", :state)
        register!(entry, "notebookfile_path", :notebook)
        meta = get(entry, "frontmatter", nothing)
        meta isa AbstractDict || continue
        register!(meta, "image", :image)
        register!(meta, "author_image", :image; profile=get(meta, "author_url", nothing))
        author = get(meta, "author", nothing)
        for a in (author isa Vector ? author : [author])
            a isa AbstractDict && register!(a, "image", :image; profile=get(a, "url", nothing))
        end
    end
    data
end

function register_network_operations!(router, session; transport=HTTP.request)
    assets = Dict{String,Tuple{Symbol,String}}()
    function operation(method, name, handler)
        HTTP.register!(router, method, "/network/$name", function (request)
            is_authenticated(session, request) || return HTTP.Response(403)
            handler(request)
        end)
    end

    # Background requests fall back silently. User actions distinguish a disabled
    # feature from a service failure or a rejected redirect.
    function fetch_service(on_success, op, url; on_deny, on_failure=on_deny, kwargs...)
        on_response(r) = 200 <= r.status < 300 ? on_success(r) : on_failure()
        try
            network_request(session, op, url; on_deny, on_reject=on_failure, on_response, transport, kwargs...)
        catch e
            e isa InterruptException && rethrow()
            @debug "Network service unavailable" op exception=e
            on_failure()
        end
    end

    for (name, url, fallback, mime) in (
        ("releases", "https://api.github.com/repos/JuliaPluto/Pluto.jl/releases", "[]", "application/json"),
        ("timings", TIMING_ENDPOINT * "pkg_load_times.csv", "", "text/csv"),
        ("packages", TIMING_ENDPOINT * "top_packages_sorted_with_deps.txt", "", "text/plain"),
    )
        operation("GET", name, _ -> begin
            fetch_service(Symbol(name), url; on_deny=() -> local_response(fallback; mime)) do r
                local_response(_body_bytes(r.body); mime)
            end
        end)
    end

    operation("GET", "featured", _ -> begin
        fetch_service(:featured, FEATURED_ENDPOINT; on_deny=bundled_examples,
                allow_destination=uri -> featured_destination(:featured, uri)) do r
            data = JSON.parse(_body_bytes(r.body); dicttype=Dict{String,Any})
            local_response(JSON.json(localize_manifest!(data, assets)))
        end
    end)

    id(request) = get(HTTP.queryparams(HTTP.URI(request.target)), "id", "")
    operation("GET", "asset", request -> begin
        asset = get(assets, id(request), nothing)
        asset === nothing && return HTTP.Response(404)
        kind, url = asset
        allow_destination(uri) = featured_destination(kind, uri)
        if kind == :image
            return fetch_service(:image, url; on_deny=thumbnail, allow_destination) do r
                mime = lowercase(strip(first(split(HTTP.header(r, "Content-Type", ""), ';'))))
                mime in ("image/png", "image/jpeg", "image/gif", "image/webp", "image/avif", "image/svg+xml") ||
                    return thumbnail()
                local_response(_body_bytes(r.body); mime=String(mime))
            end
        end
        fetch_service(kind, url; on_deny=access_disabled, on_failure=unavailable, allow_destination) do r
            local_response(_body_bytes(r.body); mime="application/octet-stream")
        end
    end)

    operation("GET", "ai-status", _ -> begin
        available = session.options.server.enable_ai_editor_features &&
            fetch_service(_ -> true, :ai_status, AI_ENDPOINT; on_deny=() -> false) &&
            fetch_service(_ -> true, :ai_access, "https://chat.openai.com/favicon.ico"; on_deny=() -> false, method="HEAD")
        local_response(string(available))
    end)

    operation("POST", "count", request -> begin
        params = HTTP.queryparams(HTTP.URI("?" * String(request_body_bytes(request))))
        page = get(params, "page", "")
        screen = get(params, "screen", "")
        url = URIs.URI("https://stats.plutojl.org/count"; query=Dict("p" => "/" * page, "s" => screen))
        fetch_service(_ -> no_content(), :count, url; on_deny=no_content)
    end)

    operation("GET", "gist", request -> begin
        gist = id(request)
        occursin(r"^[a-fA-F0-9]{1,64}$", gist) || return HTTP.Response(400)
        fetch_service(:gist, "https://api.github.com/gists/$gist"; on_deny=access_disabled, on_failure=unavailable) do r
            local_response(_body_bytes(r.body))
        end
    end)

    for (method, name, url, header) in (
        ("POST", "ai-fix", AI_ENDPOINT, "X-Pluto-Premium-LLM-Key"),
        ("POST", "feedback", FEEDBACK_ENDPOINT, ""),
        ("POST", "upload", PLUTOLAND_ENDPOINT, ""),
        ("DELETE", "delete", PLUTOLAND_ENDPOINT, "X-Creation-Secret"),
    )
        operation(method, name, request -> begin
            target = url
            if name == "delete"
                occursin(r"^[a-zA-Z0-9_-]{1,100}$", id(request)) || return HTTP.Response(400)
                target *= "/" * id(request)
            elseif name == "ai-fix" && !session.options.server.enable_ai_editor_features
                return unavailable()
            end
            headers = ["Content-Type" => String(HTTP.header(request, "Content-Type", "application/json"))]
            if !isempty(header) && !isempty(HTTP.header(request, header, ""))
                push!(headers, header => HTTP.header(request, header))
            end
            fetch_service(Symbol(name), target; on_deny=access_disabled, on_failure=unavailable,
                    method, headers, body=request_body_bytes(request)) do r
                local_response(_body_bytes(r.body); status=r.status)
            end
        end)
    end
end

thumbnail() = asset_response(project_relative_path("frontend", "img", "logo.svg"))
