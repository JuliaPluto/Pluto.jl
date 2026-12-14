using Test, Pluto, Sockets, HTTP
import URIs, JSON

@testset "Session network policy" begin
    new_session(; kwargs...) = Pluto.ServerSession(options=Pluto.Configuration.from_flat_kwargs(;
        launch_browser=false, kwargs...))
    local_only = new_session()
    enabled = new_session(external_telemetry=true)
    permits(session, op, endpoint) = Pluto.with_network(() -> true, session, op, endpoint; on_deny=() -> false)

    @testset "direction and session isolation" begin
        @test !local_only.options.server.external_telemetry
        @test enabled.options.server.external_telemetry
        @test !new_session(external_telemetry=false).options.server.external_telemetry
        for session in (local_only, enabled)
            for op in (:listen, :accept)
                @test permits(session, op, ip"127.0.0.1")
                @test permits(session, op, ip"::1")
                @test !permits(session, op, ip"0.0.0.0")
                @test !permits(session, op, ip"192.0.2.1")
                @test !permits(session, op, nothing)
            end
            @test_throws ArgumentError Pluto.port_serversocket(session, ip"0.0.0.0", nothing, 1234)
            @test permits(session, :ws, URIs.URI("ws://localhost:1234/"))
            @test permits(session, :http, URIs.URI("http://[::1]:1234/"))
        end
        for url in ("https://external.invalid", "http://localhost.example/", "http://127.0.0.1.example/",
                    "http://[2001:db8::1]/", "http://127.1/")
            uri = URIs.URI(url)
            @test !permits(local_only, :http, uri)
            @test !permits(local_only, :proxy, uri)
            @test permits(enabled, :http, uri)
            @test !permits(new_session(), :http, uri)
        end
        @test_throws ArgumentError Pluto.http_endpoint("http://localhost@external.invalid/")
        @test_throws ArgumentError Pluto.http_endpoint("file:///tmp/file")
    end

    @testset "transport boundary" begin
        calls = []
        function transport(method, url, headers, body; redirect, proxy, retry, kwargs...)
            push!(calls, (; url, redirect, proxy, retry))
            endswith(url, "/start") && return HTTP.Response(302, ["Location" => "/next"])
            endswith(url, "/next") && return HTTP.Response(307, ["Location" => "//external.invalid/data"])
            HTTP.Response(200, "done")
        end
        withenv("http_proxy" => "http://proxy.invalid:8123") do
            denied = HTTP.Response(200, "local fallback")
            request(session, url) = Pluto.network_request(session, :test, url;
                on_deny=() -> denied, on_response=r -> String(r.body), transport)
            @test request(local_only, "http://external.invalid/") === denied
            @test isempty(calls)
            @test request(local_only, "http://localhost/start") === denied
            @test [c.url for c in calls] == ["http://127.0.0.1/start", "http://127.0.0.1/next"]
            @test all(c -> !c.redirect && !c.retry && isnothing(c.proxy), calls)
            @test request(enabled, "http://localhost/start") == "done"
            @test last(calls).proxy == "http://proxy.invalid:8123"
        end
        mktempdir() do dir
            path = joinpath(dir, "test.jl")
            @test_throws Pluto.ExternalAccessDisabled Pluto.download_notebook(local_only, "https://external.invalid/test.jl", path)
            @test !isfile(path)
            @test Pluto.download_notebook(local_only, "data:,a%20%3D%201", path) == path
            @test read(path, String) == "a = 1"
        end
    end

    @testset "package changes fail before editing files" begin
        mktempdir() do dir
            notebook = Pluto.Notebook([Pluto.Cell("1")], joinpath(dir, "local.jl"))
            message = r"external_telemetry=false.*Pluto.run\(external_telemetry=true\).*https://plutojl.org"
            @test_throws message Pluto.edit_project_toml(local_only, notebook, "", "[deps]")
            @test_throws message Pluto.update_nbpkg(local_only, notebook)
            @test isempty(readdir(dir))
        end
    end

    @testset "featured assets are session-local" begin
        data = JSON.parse("""{
          "format_version":"2", "notebooks":{"example":{
            "statefile_path":"sample.plutostate", "notebookfile_path":"sample.jl",
            "frontmatter":{"image":"https://other.invalid/banner.jpg",
                "author":[{"image":"/example.png"}]}
          }}
        }"""; dicttype=Dict{String,Any})
        assets = Dict{String,Tuple{Symbol,String}}()
        Pluto.localize_manifest!(data, assets)
        item = data["notebooks"]["example"]
        @test item["frontmatter"]["image"] == "../thumbnail"
        @test length(assets) == 3
        @test all(startswith(url, "https://featured.plutojl.org/") for (_, url) in values(assets))
        @test startswith(item["statefile_path"], "asset?id=")
        @test startswith(item["frontmatter"]["author"][1]["image"], "asset?id=")
    end

    @testset "welcome page banners and avatars" begin
        data = JSON.parse("""{
          "format_version":"2", "notebooks":{
            "basic":{
              "statefile_path":"basic/Basic mathematics.plutostate",
              "notebookfile_path":"basic/Basic%20mathematics.jl",
              "frontmatter":{
                "image":"https://user-images.githubusercontent.com/1/example.png",
                "author":[{"name":"Pluto.jl","url":"https://github.com/JuliaPluto"}]
              }
            },
            "other":{
              "notebookfile_path":"https://github.com/other.jl",
              "frontmatter":{
                "image":"https://upload.wikimedia.org/wikipedia/Example%20Image.svg",
                "author_name":"Example","author_url":"https://github.com/example/"
              }
            },
            "broken":{"frontmatter":{"image":"data:text/plain,invalid"}}
          }
        }"""; dicttype=Dict{String,Any})
        assets = Dict{String,Tuple{Symbol,String}}()
        Pluto.localize_manifest!(data, assets)
        asset(path) = assets[split(path, "asset?id="; limit=2)[2]]
        basic = data["notebooks"]["basic"]
        @test asset(basic["statefile_path"]) == (:state, "https://featured.plutojl.org/basic/Basic%20mathematics.plutostate")
        @test asset(basic["notebookfile_path"]) == (:notebook, "https://featured.plutojl.org/basic/Basic%20mathematics.jl")
        @test asset(basic["frontmatter"]["image"]) == (:image, "https://user-images.githubusercontent.com/1/example.png")
        @test asset(basic["frontmatter"]["author"][1]["image"]) == (:image, "https://avatars.githubusercontent.com/JuliaPluto?s=48")
        other = data["notebooks"]["other"]
        @test isnothing(other["notebookfile_path"])
        @test asset(other["frontmatter"]["image"]) == (:image, "https://upload.wikimedia.org/wikipedia/Example%20Image.svg")
        @test asset(other["frontmatter"]["author_image"]) == (:image, "https://avatars.githubusercontent.com/example?s=48")
        @test data["notebooks"]["broken"]["frontmatter"]["image"] == "../thumbnail"

        allow_image(uri) = Pluto.featured_destination(:image, uri)
        for url in ("http://github.com/image", "https://github.com:8080/image", "https://github.com.example.org/image")
            @test !allow_image(URIs.URI(url))
        end
        calls = String[]
        function image_transport(method, url, headers, body; kwargs...)
            push!(calls, url)
            target = length(calls) == 1 ?
                "https://github-production-user-asset-6210df.s3.amazonaws.com/example.png" :
                "https://127.0.0.1/private"
            HTTP.Response(302, ["Location" => target])
        end
        for session in (local_only, enabled)
            response = Pluto.network_request(session, :image, "https://github.com/user-attachments/assets/id";
                on_deny=Pluto.thumbnail, transport=image_transport, allow_destination=allow_image)
            @test String(response.body) == String(Pluto.thumbnail().body)
            @test length(calls) == (session === local_only ? 0 : 2)
        end
        @test occursin("sandbox", HTTP.header(Pluto.default_headers_middleware(
            _ -> Pluto.local_response("<svg/>"; mime="image/svg+xml"))(HTTP.Request("GET", "/network/asset")),
            "Content-Security-Policy"))
    end

    @testset "featured asset handler fallbacks" begin
        router = HTTP.Router(Pluto.default_404_response)
        manifest = """{"format_version":"2","notebooks":{"example":{
            "frontmatter":{"image":"banner.png"},"notebookfile_path":"example.jl"}}}"""
        reply = Ref{HTTP.Response}(HTTP.Response(200, Vector{UInt8}(manifest)))
        calls = String[]
        function mock_request(method, url, headers, body; kwargs...)
            push!(calls, url)
            reply[]
        end
        Pluto.register_network_operations!(router, enabled; transport=mock_request)
        get_asset(path) = router(HTTP.Request("GET", "/network/$path&secret=$(enabled.secret)"))
        featured() = JSON.parse(String(router(HTTP.Request("GET", "/network/featured?secret=$(enabled.secret)")).body))
        item = featured()["notebooks"]["example"]
        image = item["frontmatter"]["image"]
        reply[] = HTTP.Response(302, ["Location" => "https://other.invalid/banner.png"])
        fallback = get_asset(image)
        @test String(fallback.body) == String(Pluto.thumbnail().body)
        @test HTTP.header(fallback, "Content-Type") == HTTP.header(Pluto.thumbnail(), "Content-Type")
        rejected = get_asset(item["notebookfile_path"])
        @test rejected.status == 503
        @test !occursin("external_telemetry=false", String(rejected.body))
        @test length(calls) == 3

        reply[] = HTTP.Response(200, ["Content-Type" => "text/html"], b"not an image")
        @test String(get_asset(image).body) == String(Pluto.thumbnail().body)
        @test featured()["bundled"]
        reply[] = HTTP.Response(503)
        @test String(get_asset(image).body) == String(Pluto.thumbnail().body)
        reply[] = HTTP.Response(200, ["Content-Type" => "image/png", "Set-Cookie" => "external=1"], b"banner")
        response = get_asset(image)
        @test String(response.body) == "banner"
        @test HTTP.header(response, "Content-Type") == "image/png"
        @test isempty(HTTP.header(response, "Set-Cookie", ""))
    end

    @testset "disabled features and offline services give different advice" begin
        for session in (local_only, enabled)
            router = HTTP.Router(Pluto.default_404_response)
            calls = Ref(0)
            function offline(args...; kwargs...)
                calls[] += 1
                error("simulated connection failure")
            end
            Pluto.register_network_operations!(router, session; transport=offline)
            for (method, name) in (("GET", "gist"), ("POST", "ai-fix"), ("POST", "feedback"), ("POST", "upload"), ("DELETE", "delete"))
                r = router(HTTP.Request(method, "/network/$name?id=abc&secret=$(session.secret)"))
                @test r.status == 503
                result = JSON.parse(String(r.body))
                if session === local_only
                    @test occursin("external_telemetry=false", result["error"])
                    @test result["documentation"] == Pluto.NETWORK_DOCS_URL
                else
                    @test !occursin("external_telemetry", result["error"])
                    @test occursin("connection", result["error"])
                end
            end
            @test calls[] == (session === local_only ? 0 : 5)
        end
    end

    @testset "authenticated local operations" begin
        port = Pluto.HTTP_IS_V2 ? 18746 : 18747
        session = new_session(; port, base_url="/pluto/")
        root = "http://127.0.0.1:$port/pluto/"
        server = Pluto.run!(session)
        try
            getop(name) = HTTP.get(root * "network/$name?secret=$(session.secret)"; retry=false, cookies=false)
            @test HTTP.get(root * "network/releases"; cookies=false, status_exception=false).status == 403
            guide = String(HTTP.get(root * "network-access?secret=$(session.secret)").body)
            @test occursin(r"<pre><code[^>]*>import Pluto\s+Pluto.run.*external_telemetry.*true", guide)
            @test occursin(Pluto.NETWORK_DOCS_URL, guide)
            denied = HTTP.get(root * "open?url=https%3A%2F%2Fexternal.invalid%2Ftest.jl&secret=$(session.secret)"; status_exception=false)
            @test denied.status == 403
            @test isempty(session.notebooks)
            body = String(denied.body)
            @test occursin("external_telemetry=false", body)
            @test occursin("./network-access", body)
            @test !occursin("Stacktrace", body)
            @test !occursin("report this error", body)
            @test String(getop("releases").body) == "[]"
            @test JSON.parse(String(getop("featured").body))["bundled"]
            @test String(getop("ai-status").body) == "false"
            @test isempty(getop("timings").body)
            @test isempty(getop("packages").body)
            @test HTTP.post(root * "network/count?secret=$(session.secret)"; body="page=editing&screen=1").status == 204
            @test HTTP.post(root * "network/ai-fix?secret=$(session.secret)"; body="{}", status_exception=false).status == 503
            @test HTTP.get(root * "network/gist?id=abc&secret=$(session.secret)"; status_exception=false).status == 503
            for name in ("feedback", "upload")
                @test HTTP.post(root * "network/$name?secret=$(session.secret)"; body="{}", status_exception=false).status == 503
            end
            @test HTTP.request("DELETE", root * "network/delete?id=abc&secret=$(session.secret)"; status_exception=false).status == 503
            @test HTTP.get(root * "network/asset?secret=$(session.secret)&id=http://external.invalid"; status_exception=false).status == 404
            @test HTTP.get(root * "network/unknown?secret=$(session.secret)"; status_exception=false).status == 404
            page = HTTP.get(root * "?secret=$(session.secret)")
            @test occursin("connect-src 'self'", HTTP.header(page, "Content-Security-Policy"))
            @test Pluto.network_request(session, :ping, root * "ping";
                on_deny=() -> false, on_response=r -> r.status == 200)
            HTTP.WebSockets.open("ws://127.0.0.1:$port/pluto/?secret=$(session.secret)") do ws
                HTTP.WebSockets.send(ws, Pluto.pack(Dict("type" => "connect", "client_id" => "test",
                    "request_id" => "req", "body" => Dict())))
                @test Pluto.unpack(HTTP.WebSockets.receive(ws))["type"] == "👋"
                nb = Pluto.Notebook([Pluto.Cell("1")], tempname())
                session.notebooks[nb.notebook_id] = nb
                try
                    HTTP.WebSockets.send(ws, Pluto.pack(Dict("type" => "pkg_update", "client_id" => "test",
                        "notebook_id" => string(nb.notebook_id), "request_id" => "update", "body" => Dict())))
                    reply = Pluto.unpack(HTTP.WebSockets.receive(ws))
                    @test reply["type"] == "🦆"
                    @test !reply["message"]["ok"]
                    @test occursin("external_telemetry=false", reply["message"]["why_not"])
                finally
                    delete!(session.notebooks, nb.notebook_id)
                end
            end
        finally
            close(server)
        end
    end

    @testset "open, run, edit, save and reopen" begin
        for session in (local_only, enabled, new_session())
            mktempdir() do dir
                path = joinpath(dir, "local.jl")
                write(path, sprint(Pluto.save_notebook, Pluto.Notebook([Pluto.Cell("x = 6 * 7")], path)))
                notebook = Pluto.SessionActions.open(session, path; run_async=false)
                try
                    cell = only(notebook.cells)
                    @test cell.output.body == "42"
                    cell.code = "x = ("
                    Pluto.update_save_run!(session, notebook, cell)
                    @test cell.errored
                    Pluto.PkgCompat.package_versions("Pluto")
                    cell.code = "x = 7 * 7"
                    Pluto.update_save_run!(session, notebook, cell)
                    @test cell.output.body == "49"
                    @test only(Pluto.load_notebook_nobackup(path).cells).code == cell.code
                finally
                    Pluto.SessionActions.shutdown(session, notebook; async=false)
                end
            end
        end
    end
end
