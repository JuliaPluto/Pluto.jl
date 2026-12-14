import { html } from "../imports/Preact.js"

// Only for presentation. Julia authorizes every request, including redirects.
export const external_access_disabled = (session_options) => session_options?.server?.external_telemetry === false

export const network_help = html`<a href="./network-access" target="_blank" rel="noopener">About network access</a>`

export const disabled_message = (feature) => `${feature} is unavailable because external_telemetry=false.`

export const access_notice = (feature) => html`<span>${disabled_message(feature)} ${network_help}</span>`

// Put a deadline on the whole operation, including the response body.
export const request_signal = (ms = 30000) => {
    if (AbortSignal.timeout) return AbortSignal.timeout(ms)
    const controller = new AbortController()
    setTimeout(() => controller.abort(), ms)
    return controller.signal
}
