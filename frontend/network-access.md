# Network access in Pluto

By default, `Pluto.run()` starts a local session with `external_telemetry=false`. You can create, open, edit, run and save notebooks on your computer. You can also download a local copy of a notebook or export it as HTML.

## Allow external requests for one session

Save your work, stop Pluto with **Ctrl+C** in the Julia terminal, and start it again with the following command.

```julia
import Pluto
Pluto.run(external_telemetry=true)
```

Open the new browser link printed by Pluto and reopen your notebook. Run the affected cells again. If someone else runs your Pluto server, ask them to change the launch options.

**This setting covers more than usage statistics.** Opting in allows all Pluto-managed external requests, including package downloads, update checks and usage counters. It keeps the server on loopback and leaves authentication in place. To return to the default, stop Pluto and start it with `Pluto.run()`.

## What changes with the default settings?

- **Welcome page.** Pluto shows bundled examples and local thumbnails. To open a remote notebook or GitHub Gist without opting in, download the notebook yourself and open the local `.jl` file.
- **Packages.** Pluto can read installed registries and existing notebook environments. Standard libraries still work. Pluto skips registry refreshes, dependency resolution, installation and updates. An import can fail if a dependency is missing from the notebook environment, even when it is installed in another Julia project.
- **Editor.** Local syntax errors still appear. Cloud AI fixes and package timing estimates are unavailable. Opting in keeps the separate AI controls and permission prompt in effect.
- **Sharing.** Sending feedback and uploading to or deleting from pluto.land require external access. Local exports remain available.
- **Background requests.** Pluto skips release checks and sends no usage counters.

To update a notebook's packages from a Julia script, call `Pluto.update_notebook_environment(path; external_telemetry=true)`. This permission applies to that call only. The script does not inherit a running server's settings.

If external access is already enabled and a service fails, check your connection and the URL or try again later. Changing this setting cannot restore an unavailable service.

This option governs Pluto's own traffic. Julia code in cells, third-party packages, browser extensions and separate processes can still use the network. The editor also restricts direct browser requests, so widgets that load remote resources may need local assets even after you opt in.

[Pluto's online guide to network access](https://plutojl.org/en/docs/launch-pluto/#external-telemetry)
