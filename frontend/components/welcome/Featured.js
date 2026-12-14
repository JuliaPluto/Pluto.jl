import _ from "../../imports/lodash-es.js"
import { html, useEffect, useState } from "../../imports/Preact.js"
import register from "../../imports/PreactCustomElement.js"
import { request_signal } from "../../common/NetworkAccess.js"
import { FeaturedCard } from "./FeaturedCard.js"
import { t, th } from "../../common/lang.js"

/**
 * @typedef SourceManifestNotebookEntry
 * @type {{
 *   id: String,
 *   hash: String,
 *   html_path?: String,
 *   statefile_path?: String,
 *   statefile_hash?: String,
 *   notebookfile_path?: String,
 *   frontmatter?: Record<string,any>,
 * }}
 */

/**
 * @typedef SourceManifestCollectionEntry
 * @type {{
 *   title?: String,
 *   description?: String,
 *   tags?: Array<String> | "everything",
 * }}
 */

/**
 * @typedef SourceManifest
 * @type {{
 *   notebooks: Record<string,SourceManifestNotebookEntry>,
 *   collections?: Array<SourceManifestCollectionEntry>,
 *   pluto_version?: String,
 *   julia_version?: String,
 *   format_version?: String,
 *   source_url?: String,
 *   title?: String,
 *   description?: String,
 *   binder_url?: String,
 *   slider_server_url?: String,
 * }}
 */

/**
 * This data is used as placeholder while the real data is loading from the network.
 * @type {SourceManifest[]}
 */
const placeholder_data = [
    {
        title: "Featured Notebooks",
        description: "These notebooks from the Julia community show off what you can do with Pluto. Give it a try, you might learn something new!",
        collections: [
            {
                title: "Loading...",
                tags: [],
            },
        ],
        notebooks: {},
    },
]

/** This HTML is shown instead of the featured notebooks if the user is offline. */
const offline_html = html`
    <div class="featured-source">
        <h1>${placeholder_data[0]?.title}</h1>
        <p>Here are a couple of notebooks to get started with Pluto.jl:</p>
        <div class="card-list">
            ${["Getting started", "Markdown", "Basic mathematics", "Interactivity", "PlutoUI.jl", "Plots.jl", "Tower of Hanoi", "JavaScript"].map(
                (name) => html`<featured-card>
                    <a class="banner" href=${"sample/" + encodeURIComponent(name) + ".jl"}>
                        <img src="./thumbnail" alt="" />
                    </a>
                    <h3><a href=${"sample/" + encodeURIComponent(name) + ".jl"}>${name}</a></h3>
                </featured-card>`
            )}
        </div>
    </div>
`

/**
 * If no collections are defined, then this special collection will just show all notebooks under the "Notebooks" category.
 * No collections are defined if no `pluto_export_configuration.json` file was provided to PlutoSliderServer.jl.
 * @type {SourceManifestCollectionEntry[]}
 */
const fallback_collections = [
    {
        title: "Notebooks",
        tags: "everything",
    },
]

/**
 * @typedef FeaturedSource
 * @type {{
 *  url: String,
 *  id?: String,
 *  integrity?: String,
 *  valid_until?: String
 * }}
 */

const get_id = (/** @type {FeaturedSource} */ source) => source?.id ?? source.url

/**
 * @param {{
 * sources: FeaturedSource[]?,
 * direct_html_links: boolean,
 * }} props
 */
export const Featured = ({ sources, direct_html_links }) => {
    // source_data will be a mapping from [source URL] => [data from that source]
    const [source_data, set_source_data] = useState(/** @type {Record<String,SourceManifest>} */ ({}))

    useEffect(() => {
        if (sources != null) {
            set_waited_too_long(false)
            set_source_data({})

            const ids = Array.from(new Set(sources.map(get_id)))

            const promises = ids.map((id) => {
                const sources_for_id = sources.filter((source) => get_id(source) === id)

                let result = promise_any_with_priority(
                    sources_for_id.map(async (source) => {
                        const { url, integrity, valid_until } = source

                        if (valid_until != null && new Date(valid_until) < new Date()) {
                            throw new Error(`Source ${url} is expired with valid_until ${valid_until}`)
                        }

                        if (new URL(url, location.href).origin !== location.origin) throw new Error("Expected a local manifest")
                        const data = await (await fetch(url, { integrity: integrity ?? undefined, signal: request_signal() })).json()

                        if (data.format_version !== "2") {
                            throw new Error(`Invalid format version: ${data.format_version}`)
                        }

                        return [data, id, url]
                    })
                )

                return result.then(([data, id, url]) => {
                    if (data.bundled) {
                        set_waited_too_long(true)
                        return
                    }
                    set_source_data((old) => ({
                        ...old,
                        [id]: {
                            ...data,
                            source_url: url,
                        },
                    }))
                })
            })

            Promise.any(promises).catch((e) => {
                console.error("All featured sources failed to load: ", e)
                ;(e?.errors ?? []).forEach((e) => console.error(e))
                set_waited_too_long(true)
            })
        }
    }, [sources])

    useEffect(() => {
        if (Object.entries(source_data).length > 0) {
            console.log("Sources:", source_data)
        }
    }, [source_data])

    const [waited_too_long, set_waited_too_long] = useState(false)
    useEffect(() => {
        setTimeout(() => {
            set_waited_too_long(true)
        }, 8 * 1000)
    }, [])

    const no_data = Object.entries(source_data).length === 0

    const ids = Array.from(new Set(sources?.map(get_id) ?? []))

    const sorted_on_source_order = ids.map((id) => source_data[id]).filter((d) => d != null)

    return no_data && waited_too_long
        ? offline_html
        : html`
              ${(no_data ? placeholder_data : sorted_on_source_order).map((/** @type {SourceManifest} */ data) => {
                  let collections = data?.collections ?? fallback_collections

                  return html`
                      <div class="featured-source">
                          <h1>${data.title}</h1>
                          <p>${data.description}</p>
                          ${collections.map((coll) => {
                              return html`
                                  <div class="collection">
                                      <h2>${coll.title}</h2>
                                      <p>${coll.description}</p>
                                      <div class="card-list">
                                          ${collection(Object.values(data.notebooks), coll.tags ?? []).map(
                                              (entry) => html`<${FeaturedCard} entry=${entry} source_manifest=${data} direct_html_links=${direct_html_links} />`
                                          )}
                                      </div>
                                  </div>
                              `
                          })}
                      </div>
                  `
              })}
          `
}

register(Featured, "pluto-featured", ["sources", "direct_html_links"])

/** Return all notebook entries that have at least one of the given `tags`. Notebooks are sorted on `notebook.frontmatter.order` or `notebook.id`. */
const collection = (/** @type {SourceManifestNotebookEntry[]} */ notebooks, /** @type {String[] | "everything"} */ tags) => {
    const nbs = tags === "everything" ? notebooks : notebooks.filter((notebook) => tags.some((t) => (notebook.frontmatter?.tags ?? []).includes(t)))

    let n = (s) => (isNaN(s) ? s : Number(s))
    return /** @type {SourceManifestNotebookEntry[]} */ (_.sortBy(nbs, [(nb) => n(nb?.frontmatter?.order), "id"]))
}

/**
 * Given a list promises, return promise[0].catch(() => promise[1].catch(() => promise[2]... etc))
 * @param {Promise[]} promises
 * @returns {Promise}
 */
const promise_any_with_priority = (/** @type {Promise[]} */ promises, /** @type {Promise[]} */ already_rejected = []) => {
    const first = promises[0]
    if (promises.length <= 1 || first == null) {
        return Promise.any([...promises, ...already_rejected])
    } else {
        return first.catch(() => promise_any_with_priority(promises.slice(1), [...already_rejected, first]))
    }
}
