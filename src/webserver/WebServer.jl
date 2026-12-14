import MsgPack
import UUIDs: UUID
import HTTP
import Sockets
import .PkgCompat

function open_in_default_browser(url::AbstractString)::Bool
    try
        if Sys.isapple()
            Base.run(`open $url`)
            true
        elseif Sys.iswindows() || detectwsl()
            Base.run(`powershell.exe Start "'$url'"`)
            true
        elseif Sys.islinux()
            Base.run(`xdg-open $url`, devnull, devnull, devnull)
            true
        else
            false
        end
    catch ex
        false
    end
end

function swallow_exception(f, exception_type::Type{T}) where {T}
    try
        f()
    catch e
        isa(e, T) || rethrow(e)
    end
end

"""
    Pluto.run()

Start Pluto!

## Keyword arguments
You can configure some of Pluto's more technical behaviour using keyword arguments, but this is mostly meant to support testing and strange setups like Docker. If you want to do something exciting with Pluto, you can probably write a creative notebook to do it!

    Pluto.run(; kwargs...)

For the full list, see the [`Pluto.Configuration`](@ref) module. Some **common parameters**:

- `launch_browser`: Optional. Whether to launch the system default browser. Disable this on SSH and such.
- `host` must be a loopback address (default `127.0.0.1`).
- `external_telemetry=true` opts into external requests for this session only. See [Network access](https://plutojl.org/en/docs/launch-pluto/#external-telemetry).
- `port`: Optional. The default `port` is `1234`.
- `auto_reload_from_file`: Reload when the `.jl` file is modified. The default is `false`.

## Technobabble

This will start the static HTTP server and a WebSocket server. The server runs _synchronously_ (i.e. blocking call) on `http://[host]:[port]/`.
Pluto notebooks can be started from the main menu in the web browser.
"""
function run(; kwargs...)
    options = Configuration.from_flat_kwargs(; kwargs...)
    run(options)
end

function run(options::Configuration.Options)
    session = ServerSession(; options)
    run(session)
end

const is_first_run = Ref(true)

"Return a port and serversocket to use while taking into account the `favourite_port`."
function port_serversocket(session, hostIP::Sockets.IPAddr, favourite_port, port_hint)
    with_network(session, :listen, hostIP; on_deny=() -> throw(ArgumentError("Pluto requires a loopback host"))) do
        bind_loopback(hostIP, favourite_port, port_hint)
    end
end

function bind_loopback(hostIP, favourite_port, port_hint)
    if favourite_port === nothing
        port = UInt16(port_hint)
        while true
            try
                return port, listen_socket(hostIP, port)
            catch e
                port == typemax(UInt16) && rethrow(e)
                port += UInt16(1)
            end
        end
    else
        port = UInt16(favourite_port)
        serversocket = try
            listen_socket(hostIP, port)
        catch e
            error("Cannot listen on port $port. It may already be in use, or you may not have sufficient permissions. Use Pluto.run() to automatically select an available port.")
        end
        return port, serversocket
    end
end

struct RunningPlutoServer
    http_server
    on_shutdown::Function
    initial_registry_update_task::Task
end

function Base.close(ssc::RunningPlutoServer)
    # Disconnect clients and shut down notebooks first: closing the HTTP server
    # is graceful, i.e. it waits for the open (WebSocket) connections to finish.
    ssc.on_shutdown()
    close(ssc.http_server)
    wait(ssc.http_server)
    wait(ssc.initial_registry_update_task)
end

function Base.wait(ssc::RunningPlutoServer)
    try
        # create blocking call and switch the scheduler back to the server task, so that interrupts land there
        while isopen(ssc.http_server)
            sleep(.1)
        end
    catch e
        println()
        println()
        (e isa InterruptException) || rethrow(e)
    finally
        Base.close(ssc)
    end

    nothing
end

"""
    run(session::ServerSession)

Specifiy the [`Pluto.ServerSession`](@ref) to run the web server on, which includes the configuration. Passing a session as argument allows you to start the web server with some notebooks already running. See [`SessionActions`](@ref) to learn more about manipulating a `ServerSession`.
"""
function run(session::ServerSession)
    Base.wait(run!(session))
end

"""
Generate a middleware that records the `token` url parameter passed in by Binder,
so that it can be added to every URL that Pluto prints (and you can share that URL
to collaborate).
"""
function create_binder_token_middleware(session::ServerSession)
    function binder_token_middleware(handler)
        function (request::HTTP.Request)
            params = HTTP.queryparams(HTTP.URI(request.target))
            if haskey(params, "token") && params["token"] ∉ ("null", "undefined", "") && session.binder_token === nothing
                session.binder_token = params["token"]
            end
            handler(request)
        end
    end
end

"""
Middleware that turns an exception thrown while handling a request into a `500` error page,
and logs it. The details only go to the log, since the request might not be authenticated.
"""
function internal_error_middleware(handler)
    function (request::HTTP.Request)
        try
            handler(request)
        catch e
            @error "Failed to handle request" request.method path = HTTP.URI(request.target).path exception = (e, catch_backtrace())
            error_response(500, "Internal server error", "Pluto ran into an unexpected error while handling this request. The details are in the terminal where Pluto is running. Please <a href='https://github.com/JuliaPluto/Pluto.jl/issues'>report this error</a>!")
        end
    end
end

"Middleware that adds the headers that Pluto sets on every HTTP response."
function default_headers_middleware(handler)
    function (request::HTTP.Request)
        response = handler(request)
        set_content_length!(response)
        # https://github.com/fonsp/Pluto.jl/pull/722
        HTTP.setheader(response, "Referrer-Policy" => "same-origin")
        HTTP.setheader(response, "X-DNS-Prefetch-Control" => "off")
        # An SVG opened directly must not run scripts with the editor's origin.
        policy = if HTTP.header(response, "Content-Type", "") == "image/svg+xml"
            "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:"
        else
            "default-src 'self' data: blob:; connect-src 'self' data: blob: ws://localhost:* ws://127.0.0.1:*; " *
            "script-src 'self' 'unsafe-inline' 'unsafe-eval' data: blob:; style-src 'self' 'unsafe-inline'; " *
            "img-src 'self' data: blob:; object-src 'none'; base-uri 'self'; form-action 'self'"
        end
        HTTP.setheader(response, "Content-Security-Policy" => policy)
        # https://www.w3.org/Protocols/rfc2616/rfc2616-sec14.html#:~:text=is%202%20minutes.-,14.38%20Server
        HTTP.setheader(response, "Server" => "Pluto.jl/$(PLUTO_VERSION_STR[2:end]) Julia/$(JULIA_VERSION_STR[2:end])")
        response
    end
end

function run!(session::ServerSession)
    if is_first_run[]
        is_first_run[] = false
        @info "Loading..."
    end
    if !session.options.security.require_secret_for_open_links
        @warn "Dangerous setting:\n\n\trequire_secret_for_open_links = false\n\nDo not use this setting on your own computer – it allows any website to run arbitrary code on your computer. Only use this on an isolated disposable server like Binder, or when using your own authentication layer."
    end
        
    warn_julia_compat()

    pluto_router = http_router_for(session)
    store_session_middleware = create_session_context_middleware(session)
    store_binder_token_middleware = create_binder_token_middleware(session)
    app = pluto_router |> auth_middleware |> store_session_middleware |> store_binder_token_middleware |> internal_error_middleware |> default_headers_middleware
    # `HTTP.streamhandler` reads the request body, calls `app`, and writes the response.
    streamed_app = HTTP.streamhandler(app)

    host = session.options.server.host
    hostIP = host == "localhost" ? Sockets.ip"127.0.0.1" : parse(Sockets.IPAddr, host)
    favourite_port = session.options.server.port
    port_hint = session.options.server.port_hint

    local port, serversocket = port_serversocket(session, hostIP, favourite_port, port_hint)

    let n = session.options.server.notebook
        SessionActions.open.((session,), 
            n === nothing ? [] : 
            n isa AbstractString ? [n] : 
            n;
            run_async=true,
        )
    end

    on_shutdown() = @sync begin
        # Called by `Base.close(::RunningPlutoServer)`, before the HTTP server is closed.
        @info("\nClosing Pluto... Restart Julia for a fresh session. \n\nHave a nice day! 🎈\n\n")
        # TODO: put do_work tokens back
        @async swallow_exception(() -> close(serversocket), Exception)
        for client in values(session.connected_clients)
            @async swallow_exception(() -> close(client.stream), Exception)
        end
        empty!(session.connected_clients)
        for nb in values(session.notebooks)
            @asynclog SessionActions.shutdown(session, nb; keep_in_session=false, async=false, verbose=false)
        end
    end

    server = http_listen!(serversocket) do http::HTTP.Stream
        # Use the socket, never Host, Origin or a forwarded address, for both protocols.
        if !with_network(() -> true, session, :accept, peer_ip(http); on_deny=() -> false)
            HTTP.setstatus(http, 403)
            HTTP.startwrite(http)
            HTTP.closewrite(http)
            return
        end
        # the if statement below asks if the current request is a "websocket upgrade" request: the start of a websocket connection.
        if HTTP.WebSockets.isupgrade(http.message)
            secret_required = let
                s = session.options.security
                s.require_secret_for_access || s.require_secret_for_open_links
            end
            finish() = try
                HTTP.setstatus(http, 403)
                HTTP.startwrite(http)
                write(http, "Forbidden")
                HTTP.closewrite(http)
            catch e
                if !is_disconnection_exception(e)
                    rethrow(e)
                end
            end
            if !secret_required || is_authenticated(session, http.message)
                upgraded = Ref(false)
                try
                    # "upgrade" means accept and start the websocket connection that the client requested
                    HTTP.WebSockets.upgrade(http; WEBSOCKET_UPGRADE_KWARGS...) do clientstream
                        upgraded[] = true
                        if HTTP.WebSockets.isclosed(clientstream)
                            return
                        end
                        found_client_id_ref = Ref(Symbol(:none))
                        try
                            # the loop below will keep running for this websocket connection, it iterates over all incoming websocket messages.
                            for message in clientstream
                                # This stream contains data received over the WebSocket.
                                # It is formatted and MsgPack-encoded by send(...) in PlutoConnection.js
                                local parentbody = nothing
                                local did_read = false
                                try
                                    parentbody = unpack(message)
                                    
                                    # for debug only
                                    let
                                        lag = session.options.server.simulated_lag
                                        (lag > 0) && sleep(lag * (0.5 + rand())) # sleep(0) would yield to the process manager which we dont want
                                    end
                                    
                                    did_read = true
                                    if found_client_id_ref[] === :none
                                        found_client_id_ref[] = Symbol(parentbody["client_id"])
                                    end
                                    process_ws_message(session, parentbody, clientstream)
                                catch ex
                                    if ex isa InterruptException || ex isa HTTP.WebSockets.WebSocketError || ex isa EOFError
                                        # that's fine!
                                    else
                                        bt = catch_backtrace()
                                        if did_read
                                            @warn "Processing message failed for unknown reason:" parentbody exception = (ex, bt)
                                        else
                                            @warn "Reading WebSocket client stream failed for unknown reason:" parentbody exception = (ex, bt)
                                        end
                                    end
                                end
                            end
                        catch ex
                            if ex isa InterruptException || ex isa HTTP.WebSockets.WebSocketError || is_disconnection_exception(ex)
                                # that's fine!
                            else
                                bt = stacktrace(catch_backtrace())
                                @warn "Reading WebSocket client stream failed for unknown reason:" exception = (ex, bt)
                            end
                        finally
                            if haskey(session.connected_clients, found_client_id_ref[])
                                @debug "Removing client $(found_client_id_ref[]) from connected_clients"
                                delete!(session.connected_clients, found_client_id_ref[])
                            end
                        end
                    end
                catch ex
                    if ex isa InterruptException || is_disconnection_exception(ex)
                        # that's fine!
                    else
                        bt = stacktrace(catch_backtrace())
                        @warn "HTTP upgrade failed for unknown reason" exception = (ex, bt)
                    end
                finally
                    # if we never wrote a response, then do it now
                    if !upgraded[] && isopen(http)
                        finish()
                    end
                end
            else
                finish()
            end
        else
            # then it's a regular HTTP request, not a WS upgrade
            try
                streamed_app(http)
            catch e
                # @warn "Attempted to write to a closed stream at $(http.message.target)"
                is_disconnection_exception(e) || rethrow(e)
            end
        end
    end

    server_running() =
        try
            literal = hostIP isa Sockets.IPv6 ? "[$hostIP]" : string(hostIP)
            network_request(session, :ping, "http://$literal:$port$(session.options.server.base_url)ping";
                on_deny=() -> false, on_response=r -> r.status == 200)
        catch
            false
        end
    # Wait for the server to start up before opening the browser. We have a 5 second grace period for allowing the connection, and then 10 seconds for the server to write data.
    WorkspaceManager.poll(server_running, 5.0, 1.0)

    address = pretty_address(session, hostIP, port)
    if session.options.server.launch_browser && with_network(() -> open_in_default_browser(address),
            session, :browser, http_endpoint(address); on_deny=() -> false)
        @info("\nOpening $address in your default browser... ~ have fun!\n\n")
    else
        @info("\nGo to $address in your browser to start writing ~ have fun!\n\n")
    end
    @info("\nPress Ctrl+C in this terminal to stop Pluto\n\n")

    # Trigger ServerStartEvent with server details
    try_event_call(session, ServerStartEvent(address, port))

    initial_registry_update_task = @asynclog with_package_network(session; on_deny=() -> nothing) do
        withtoken(pkg_token) do
            will_update = !PkgCompat.check_registry_age()
            PkgCompat.update_registries(; force=false)
            will_update && println("    Updating registry done ✓")
        end
    end

    return RunningPlutoServer(server, on_shutdown, initial_registry_update_task)
end
precompile(run, (ServerSession, HTTP.Handlers.Router{Symbol("##001")}))

function pretty_address(session::ServerSession, hostIP, port)
    root = if session.options.server.root_url !== nothing
        @assert endswith(session.options.server.root_url, "/")
        replace(session.options.server.root_url, "{PORT}" => string(Int(port)))
    elseif haskey(ENV, "JULIAHUB_APP_URL")
        "$(ENV["JULIAHUB_APP_URL"])proxy/$(Int(port))/"
    elseif haskey(ENV, "JH_APP_URL")
        # legacy name for JULIAHUB_APP_URL, still set on older JuliaHub jobs
        "$(ENV["JH_APP_URL"])proxy/$(Int(port))/"
    else
        host_str = string(hostIP)
        host_pretty = if isa(hostIP, Sockets.IPv6)
            if host_str == "::1"
                "localhost"
            else
                "[$(host_str)]"
            end
        elseif host_str == "127.0.0.1" # Assuming the other alternative is IPv4
            "localhost"
        else
            host_str
        end
        port_pretty = Int(port)
        base_url = session.options.server.base_url
        "http://$(host_pretty):$(port_pretty)$(base_url)"
    end

    url_params = Dict{String,String}()

    if session.options.security.require_secret_for_access
        url_params["secret"] = session.secret
    end
    fav_notebook = let n = session.options.server.notebook
        n isa AbstractVector ? (isempty(n) ? nothing : first(n)) : n
    end
    new_root = if fav_notebook !== nothing
        # since this notebook already started running, this will get redicted to that session
        url_params["path"] = string(fav_notebook)
        root * "open"
    else
        root
    end
    string(HTTP.URI(HTTP.URI(new_root); query = url_params))
end

"""
All messages sent over the WebSocket from the client get decoded+deserialized and end up here.

It calls one of the functions from the `responses` Dict, see the file Dynamic.jl.
"""
function process_ws_message(session::ServerSession, parentbody::Dict, clientstream)
    client_id = Symbol(parentbody["client_id"])
    client = get!(session.connected_clients, client_id) do 
        ClientSession(client_id, clientstream, session.options.server.simulated_lag)
    end
    client.stream = clientstream # it might change when the same client reconnects

    messagetype = Symbol(parentbody["type"])
    request_id = Symbol(parentbody["request_id"])

    notebook = if haskey(parentbody, "notebook_id") && parentbody["notebook_id"] !== nothing
        notebook = let
            notebook_id = UUID(parentbody["notebook_id"])
            get(session.notebooks, notebook_id, nothing)
        end

        if messagetype === :connect
            if notebook === nothing
                messagetype === :connect || @warn "Remote notebook not found locally!"
            else
                client.connected_notebook = notebook
            end
        end

        notebook
    else
        nothing
    end

    body = parentbody["body"]

    if haskey(responses, messagetype)
        responsefunc = responses[messagetype]
        try
            responsefunc(ClientRequest(session, notebook, body, Initiator(client, request_id)))
        catch ex
            @warn "Response function to message of type $(repr(messagetype)) failed"
            rethrow(ex)
        end
    else
        @warn "Message of type $(messagetype) not recognised"
    end
end
