import { request_signal } from "./NetworkAccess.js"

export const new_update_message = (client) =>
    fetch_pluto_releases()
        .then((releases) => {
            if (!releases.length) return
            const local = client.version_info.pluto
            const latest = releases[releases.length - 1].tag_name
            console.log(`Pluto version ${local}`)
            const local_index = releases.findIndex((r) => r.tag_name === local)
            if (local_index !== -1) {
                const updates = releases.slice(local_index + 1)
                const recommended_updates = updates.filter((r) => r.body.toLowerCase().includes("recommended update"))
                if (recommended_updates.length > 0) {
                    console.log(`Newer version ${latest} is available`)
                    if (!client.version_info.dismiss_update_notification) {
                        alert(
                            "A new version of Pluto.jl is available! 🎉\n\n    You have " +
                                local +
                                ", the latest is " +
                                latest +
                                '.\n\nYou can update Pluto.jl using the julia package manager:\n    import Pkg; Pkg.update("Pluto")\nAfterwards, exit Pluto.jl and restart julia.'
                        )
                    }
                }
            }
        })
        .catch(() => {
            // Having this as a uncaught promise broke the frontend tests for me
            // so I'm just swallowing the error explicitly - DRAL
        })

const fetch_pluto_releases = async () => {
    const response = await fetch("./network/releases", { signal: request_signal() })
    return (await response.json()).reverse()
}
