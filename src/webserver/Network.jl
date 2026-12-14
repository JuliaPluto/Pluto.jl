import Sockets
import URIs

const NETWORK_DOCS_URL = "https://plutojl.org/en/docs/launch-pluto/#external-telemetry"

struct ExternalAccessDisabled <: Exception
    feature::String
    opt_in::String
end
ExternalAccessDisabled(feature) = ExternalAccessDisabled(feature, "Pluto.run(external_telemetry=true)")

function Base.showerror(io::IO, e::ExternalAccessDisabled)
    print(io, e.feature, " is unavailable because external_telemetry=false. ",
        "To allow external requests, use ", e.opt_in, ". ",
        "See ", NETWORK_DOCS_URL)
end

# A literal address is essential here. Resolving a name to find out whether
# resolving it is allowed would itself send a request.
is_loopback(::Any) = false
is_loopback(ip::Sockets.IPv4) = ip.host >> 24 == 127
is_loopback(ip::Sockets.IPv6) = ip == Sockets.ip"::1"
function is_loopback(uri::URIs.URI)
    host = lowercase(uri.host)
    host == "localhost" && return true
    occursin(r"^[0-9a-f:.]+$", host) || return false
    ip = try
        parse(Sockets.IPAddr, host)
    catch
        return false
    end
    # Only accept canonical literals. Never pass an ambiguous address to another parser.
    string(ip) == host && is_loopback(ip)
end

"""
Run one network operation, or return the caller's local fallback. A missing
endpoint means an opaque operation (e.g. Pkg can choose its own mirrors).
Only outbound operations can be opted into. Unknown peers fail closed.
"""
function with_network(f, session::ServerSession, operation::Symbol, endpoint; on_deny)
    allowed = if operation in (:listen, :accept)
        endpoint isa Sockets.IPAddr && is_loopback(endpoint)
    else
        is_loopback(endpoint) || session.options.server.external_telemetry
    end
    allowed ? f() : on_deny()
end

@static if HTTP_IS_V2
    function peer_ip(stream)
        peer = HTTP.peeraddr(stream)
        peer === nothing && return nothing
        T = length(peer.ip) == 4 ? Sockets.IPv4 : Sockets.IPv6
        T(foldl((acc, byte) -> (acc << 8) | byte, peer.ip; init=zero(length(peer.ip) == 4 ? UInt32 : UInt128)))
    end
else
    peer_ip(stream) = first(Sockets.getpeername(stream))
end

function http_endpoint(url)
    raw = string(url)
    occursin(r"[\\\x00-\x20\x7f]", raw) && throw(ArgumentError("Invalid HTTP URL"))
    uri = URIs.URI(raw)
    uri.scheme in ("http", "https") && isempty(uri.userinfo) && !isempty(uri.host) ||
        throw(ArgumentError("Expected an HTTP(S) URL without credentials"))
    lowercase(uri.host) == "localhost" ? URIs.URI(uri; host="127.0.0.1") : uri
end

# Bypass ambient proxies entirely for loopback, including after redirects.
# Never let HTTP.jl select another proxy behind the policy's back.
function network_proxy(uri)
    is_loopback(uri) && return nothing
    name = uri.scheme == "https" ? "https_proxy" : "http_proxy"
    proxy = get(ENV, name, get(ENV, uppercase(name), ""))
    isempty(proxy) ? nothing : http_endpoint(proxy)
end

# Only upstream responses go through on_response. A local fallback can itself
# be an HTTP response, and must pass through unchanged even on a later hop.
function network_request(session, operation, url; on_deny, on_reject=on_deny, on_response=identity,
        method="GET", headers=Pair{String,String}[], body=UInt8[],
        transport=HTTP.request, allow_destination=(_ -> true))
    function request_hop(uri, request_headers, redirects_left)
        # A rejected URL or redirect can occur even with external access enabled.
        allow_destination(uri) || return on_reject()
        with_network(session, operation, uri; on_deny) do
            proxy = network_proxy(uri)
            function send()
                response = transport(method, string(uri), request_headers, body;
                    redirect=false, proxy=proxy === nothing ? nothing : string(proxy),
                    cookies=false, status_exception=false, retry=false, CLIENT_TIMEOUT_KWARGS...)
                response.status in (301, 302, 303, 307, 308) || return on_response(response)
                # Never forward a submission or credentials to a redirect target.
                method in ("GET", "HEAD") || return on_reject()
                location = HTTP.header(response, "Location", "")
                (isempty(location) || redirects_left == 0) && return on_reject()
                next = http_endpoint(URIs.resolvereference(uri, location))
                request_hop(next, Pair{String,String}[], redirects_left - 1)
            end
            proxy === nothing ? send() : with_network(send, session, :proxy, proxy; on_deny)
        end
    end
    request_hop(http_endpoint(url), headers, 5)
end

function download_notebook(session, url, path)
    startswith(url, "data:") && return DownloadCool.download_cool(url, path)
    response = try
        network_request(session, :notebook, url;
            on_deny=() -> throw(ExternalAccessDisabled("Notebook download")),
            on_reject=() -> throw(SessionActions.UserError("Pluto could not follow the notebook link. Check the URL or open a local file.")))
    catch e
        e isa Union{InterruptException,ExternalAccessDisabled,SessionActions.UserError} && rethrow()
        @debug "Notebook download failed" exception=e
        throw(SessionActions.UserError("Pluto could not download the notebook. Check the URL and your connection, or open a local file."))
    end
    response.status == 200 || throw(SessionActions.UserError("The notebook server returned HTTP $(response.status). Check the URL or open a local file."))
    write(path, _body_bytes(response.body))
    path
end

# Pkg's resolver, registry updates and artifact installers can all initiate
# connections independently. Do not enter them at all in a local-only session.
with_package_network(f, session; on_deny) =
    with_network(f, session, :packages, nothing; on_deny)
