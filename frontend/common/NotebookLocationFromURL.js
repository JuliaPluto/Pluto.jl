import { request_signal } from "./NetworkAccess.js"

// should strip characters similar to how github converts filenames into the #file-... URL hash.
// test on: https://gist.github.com/fonsp/f7d230da4f067a11ad18de15bff80470
const gist_normalizer = (str) =>
    str
        .toLowerCase()
        .normalize("NFD")
        .replace(/[^a-z1-9]/g, "")

export const guess_notebook_location = async (path_or_url) => {
    let u
    try {
        u = new URL(path_or_url)
    } catch {
        // Local paths need not be valid URLs.
    }
    if (u && ["http:", "https:", "ftp:", "ftps:"].includes(u.protocol)) {
        if (u.host === "pluto.land") {
            console.log("pluto.land URL detected")
            const parts = u.pathname.substring(1).split("/")
            if (parts.length >= 2 && parts[0] === "n") {
                return {
                    type: "url",
                    display_url: `https://pluto.land/n/${parts[1]}`,
                    path_or_url: `https://pluto.land/n/${parts[1]}/notebookfile`,
                }
            }
        }
        if (u.host === "gist.github.com") {
            console.log("Gist URL detected")
            const parts = u.pathname.substring(1).split("/")
            const gist_id = parts[1] ?? parts[0]
            if (!gist_id || !/^[a-fA-F0-9]{1,64}$/.test(gist_id)) throw new Error("Invalid Gist ID")
            const response = await fetch(`./network/gist?id=${encodeURIComponent(gist_id)}`, { signal: request_signal() })
            if (!response.ok) throw new Error("Gist unavailable")
            const gist = await response.json()
            const files = Object.values(gist.files)

            const selected = files.find((f) => gist_normalizer("#file-" + f.filename) === gist_normalizer(u.hash))
            if (selected != null) {
                return {
                    type: "url",
                    path_or_url: selected.raw_url,
                }
            }

            return {
                type: "url",
                path_or_url: files[0].raw_url,
            }
        } else if (u.host === "github.com") {
            u.searchParams.set("raw", "true")
        }
        return {
            type: "url",
            path_or_url: u.href,
        }
    } else {
        /* Remove eventual single/double quotes from the path if they surround it, see
          https://github.com/fonsp/Pluto.jl/issues/1639 */
        if (path_or_url[path_or_url.length - 1] === '"' && path_or_url[0] === '"') {
            path_or_url = path_or_url.slice(1, -1) /* Remove first and last character */
        }
        return {
            type: "path",
            path_or_url: path_or_url,
        }
    }
}
