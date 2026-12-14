import { html, useEffect, useState } from "../imports/Preact.js"
import _ from "../imports/lodash-es.js"

//@ts-ignore
import { useDialog } from "../common/useDialog.js"
import { useEventListener } from "../common/useEventListener.js"
import { t, th } from "../common/lang.js"
import { exportNotebookDesktop, WarnForVisisblePasswords } from "./ExportBanner.js"
import { useMillisSinceTruthy } from "./RunArea.js"
import { cl } from "../common/ClassTable.js"
import { access_notice, request_signal } from "../common/NetworkAccess.js"

/** Add the &offline_bundle=true query parameter to a URL string */
export const with_offline_bundle_query = (/** @type {string | URL | undefined} */ url) => {
    if (!url) return url
    if (url?.toString().startsWith("data:")) return url
    const u = new URL(url, window.location.href)
    u.searchParams.set("offline_bundle", "true")
    return u.toString()
}

/**
 * @param {{
 *  notebook_id: String,
 *  blocked: boolean,
 * }} props
 * */
export const PlutoLandUpload = ({ notebook_id, blocked }) => {
    const [dialog_ref, open, close, _toggle] = useDialog()
    const [open_event_detail, set_open_event_detail] = useState(/** @type {Record<string, unknown>} */ ({}))
    const { download_url, download_filename } = open_event_detail

    useEventListener(
        window,
        "open pluto html export",
        (/** @type {CustomEvent} */ e) => {
            set_open_event_detail(e.detail)
            open()
        },
        [open, set_open_event_detail]
    )

    const [upload_flow_state, set_upload_flow_state] = useState("waiting")
    const [plutoland_data, set_plutoland_data] = useState(/** @type {{id: string, creation_secret: string} | null} */ (null))

    const [upload_progress, set_upload_progress] = useState(0)
    const [error_message, set_error_message] = useState("")

    // Show some fake progress while the server is processing the upload
    const [fake_progressing, set_fake_progressing] = useState(false)
    const fake_progress = useMillisSinceTruthy(fake_progressing)
    useEffect(() => {
        if (fake_progressing && fake_progress) {
            const y = 1.0 - Math.exp(-2 * (fake_progress / 1000))
            set_upload_progress(Math.min(0.7 + y * 0.3, 1.0))
        }
    }, [fake_progress, fake_progressing])

    const on_plutoland_upload = async () => {
        try {
            set_error_message("")
            set_upload_flow_state("generating")
            set_upload_progress(0)

            // We download the HTML export **without** offline bundle. This makes the file much smaller so there is less work for pluto.land.
            const notebook_response = await fetch(String(download_url), { signal: request_signal(60000) })
            if (!notebook_response.ok) throw new Error("Export failed")
            const notebook_blob = await notebook_response.blob()

            set_upload_flow_state("uploading")
            set_upload_progress(0.1)
            const response = await upload_to_plutoland(notebook_blob, (progress) => {
                set_upload_progress(0.1 + progress * 0.6)
                if (progress >= 1.0) set_fake_progressing(true)
            })

            if (response.status === 200) {
                const data = JSON.parse(response.response)
                if (typeof data?.id !== "string" || !/^[a-zA-Z0-9_-]{1,100}$/.test(data.id) || typeof data.creation_secret !== "string" || !data.creation_secret) {
                    throw new Error("Invalid upload response")
                }
                set_plutoland_data({ id: data.id, creation_secret: data.creation_secret })
                set_upload_flow_state("success")
            } else {
                throw new Error("Upload failed")
            }
        } catch (error) {
            set_upload_flow_state("waiting")
            set_error_message("Pluto could not confirm the upload. Check your connection or download the HTML file instead.")
        } finally {
            set_fake_progressing(false)
        }
    }

    const prog = html`<progress class="ple-plutoland-progress" max="100" value=${upload_progress * 100}>${Math.round(upload_progress * 100)}%</progress>`

    const is_recording = open_event_detail.is_recording ?? false

    return html`<dialog ref=${dialog_ref} class="export-html-dialog">
        <div class="ple-download ple-option">
            <p>${th(is_recording ? "t_plutoland_download_description_recording" : "t_plutoland_download_description")}</p>
            <div class="ple-bigbutton-container">
                <a
                    class="ple-bigbutton"
                    href=${String(download_url)}
                    target="_blank"
                    download=${download_filename ?? ""}
                    onClick=${(e) => {
                        exportNotebookDesktop(e, "html", notebook_id)
                        close()
                    }}
                >
                    ${th("t_plutoland_download")} ${InlineIonicon("download-outline", { inlineMargin: true })}
                </a>
            </div>
        </div>
        <div class="ple-or" aria-hidden="true"><span>${th("t_plutoland_choose_up_or_down")}</span></div>
        <div class="ple-plutoland ple-option">
            <p>
                ${th(is_recording ? "t_plutoland_upload_description_recording" : "t_plutoland_upload_description", {
                    plutoland: html`<a href="https://pluto.land/" target="_blank">pluto.land</a>`,
                })}
            </p>
            <div class="ple-bigbutton-container">
                ${blocked ? access_notice("Sharing on pluto.land") : upload_flow_state === "waiting"
                    ? html`
                          <a
                              class="ple-bigbutton"
                              href="https://pluto.land/"
                              target="_blank"
                              download=""
                              onClick=${(e) => {
                                  e.preventDefault()
                                  on_plutoland_upload()
                              }}
                          >
                              ${th("t_plutoland_upload_upload", {
                                  plutoland: html`<strong>pluto.land</strong>`,
                              })}
                              ${InlineIonicon("cloud-upload-outline", { inlineMargin: true })}
                          </a>
                      `
                    : upload_flow_state === "uploading" || upload_flow_state === "generating"
                      ? html` <div class="ple-plutoland-phase">
                            <p>${th("t_plutoland_upload_uploading")}</p>
                            ${prog}
                        </div>`
                      : upload_flow_state === "success" && plutoland_data
                        ? html` <div class="ple-plutoland-phase">
                              <p>${th(is_recording ? "t_plutoland_upload_success_recording" : "t_plutoland_upload_success")}</p>
                              <div class="ple-plutoland-url-container">
                                  <a href=${`https://pluto.land/n/${plutoland_data.id}`} target="_blank" class="ple-plutoland-url">
                                      ${`https://pluto.land/n/${plutoland_data.id}`}
                                  </a>
                                  <a
                                      href="#"
                                      title=${t("t_plutoland_upload_delete")}
                                      onClick=${async (e) => {
                                          e.preventDefault()

                                          set_error_message("")
                                          const response = await fetch(`./network/delete?id=${encodeURIComponent(plutoland_data.id)}`, {
                                              signal: request_signal(),
                                              method: "DELETE",
                                              headers: {
                                                  "X-Creation-Secret": plutoland_data.creation_secret,
                                              },
                                          }).catch(() => null)
                                          if (!response?.ok) return set_error_message("Pluto could not confirm deletion. Check your connection and try again.")
                                          set_upload_flow_state("waiting")
                                          set_plutoland_data(null)
                                      }}
                                  >
                                      ${InlineIonicon("trash-bin-outline", { inlineMargin: true })}
                                  </a>
                              </div>
                          </div>`
                        : null}
            </div>
            ${error_message && html`<p role="alert">${error_message}</p>`}
        </div>
        <div class="final"><button onClick=${close}>${t("t_frontmatter_cancel")}</button></div>
    </dialog>`
}

export const InlineIonicon = (icon_name, { inlineMargin = false } = {}) => {
    return html`<span class=${cl({ "ionicon-icon": true, "ionicon-icon-margin": inlineMargin })} data-icon=${icon_name} data-inline="true"></span>`
}

// Transfer file data to the pluto.land API
/** @returns {Promise<XMLHttpRequest>} */
const upload_to_plutoland = (/** @type {File | Blob} */ filesource, onprogress = (val, xhr) => {}) =>
    new Promise((resolve, reject) => {
        let xhr = new XMLHttpRequest()

        xhr.onload = function (e) {
            console.log("done", e, xhr)
            onprogress(1.0, xhr)

            resolve(xhr)
        }

        xhr.onerror = reject
        xhr.onabort = reject

        xhr.open("POST", "./network/upload", true)
        xhr.timeout = 60000
        xhr.ontimeout = reject

        xhr.upload.onprogress = function (e) {
            console.log("progress", e, xhr)
            let progress = e.loaded / e.total
            onprogress(progress, xhr)
        }
        let data = new FormData()
        data.append("file0", filesource)
        xhr.send(data)
    })
