// Run against a fresh default session, with its authenticated loopback URL in PLUTO_URL.
// Requires playwright-core and CHROME_BIN pointing to a Chromium-family browser.
import assert from "node:assert/strict"
import { chromium } from "playwright-core"

const base = new URL(process.env.PLUTO_URL)
assert(["127.0.0.1", "localhost", "[::1]"].includes(base.hostname))
const browser = await chromium.launch({ executablePath: process.env.CHROME_BIN, headless: true })
try {
    const page = await browser.newPage()
    page.setDefaultTimeout(90000)
    const unexpected = []
    const page_errors = []
    page.on("pageerror", (error) => page_errors.push(error.message))
    const operations = new Set()
    const check = (url) => {
        if (!/^(https?|wss?):/.test(url)) return
        const { host, pathname } = new URL(url)
        if (host !== base.host) unexpected.push(host)
        if (pathname.includes("/network/")) operations.add(pathname.split("/").pop())
    }
    page.on("request", (request) => check(request.url()))
    page.on("websocket", (socket) => check(socket.url()))
    page.on("console", (msg) => {
        if (msg.text().includes("Content Security Policy")) unexpected.push(msg.text())
    })
    await page.addInitScript(() => {
        // Keep the real timer installed, but also let this test fire the exact callback.
        const interval = window.setInterval
        window.setInterval = function (fn, delay, ...args) {
            if (delay === 15 * 60 * 1000) window.idleTick = fn
            return interval(fn, delay, ...args)
        }
    })
    await page.goto(base.href)
    await page.locator('#featured a[href*="Getting"]').first().waitFor()
    await page.waitForFunction(() => document.querySelector("#featured img")?.naturalWidth > 0)
    await page.locator("#featured").getByText("external_telemetry=false").waitFor()
    const guideOpened = page.waitForEvent("popup")
    await page.locator('#featured a[href="./network-access"]').click()
    const guide = await guideOpened
    assert.match(await guide.locator("main").innerText(), /Pluto.run\(external_telemetry=true\)/)
    await guide.close()
    await page.locator("#open .cm-content").click()
    await page.keyboard.insertText("https://gist.github.com/user/abc123")
    await page.locator("#open pluto-filepicker button").click()
    await page.locator('#open [role="alert"]').filter({ hasText: "external_telemetry=false" }).waitFor()
    assert.equal(new URL(page.url()).pathname, base.pathname)
    await page.locator('a[href="new"]').first().click()
    const input = page.locator("pluto-cell pluto-input .cm-content").first()
    await input.waitFor()
    await page.waitForFunction(() => !document.body.classList.contains("loading"))
    const edit = async (code) => {
        await input.click()
        await page.keyboard.press("ControlOrMeta+a")
        await page.keyboard.insertText(code)
        await page.keyboard.press("Shift+Enter")
    }
    const response = (name) => page.waitForResponse((r) => new URL(r.url()).pathname.endsWith("/network/" + name))
    await edit("6 * 7")
    await page.locator("pluto-output").filter({ hasText: "42" }).first().waitFor()
    const timings = response("timings")
    await edit("using Dates")
    await page.locator("pkg-status-mark button").first().click()
    assert.equal(await (await timings).text(), "")
    await page.keyboard.press("Escape")
    await edit("using MissingPlutoOfflineTestPackage")
    await page.locator('jlerror a[href="./network-access"]').first().waitFor()
    assert.match(await page.locator("jlerror").first().innerText(), /external_telemetry=false/)
    await page.evaluate(() => {
        const id = new URL(location.href).searchParams.get("id")
        window.dispatchEvent(new CustomEvent("open pluto html export", { detail: { download_url: "./notebookexport?id=" + id } }))
    })
    const dialog = page.locator("dialog.export-html-dialog")
    await dialog.waitFor()
    assert.match(await dialog.innerText(), /external_telemetry=false/)
    assert.equal(await dialog.locator(".ple-download a").count(), 1)
    await page.keyboard.press("Escape")
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("pluto open settings")))
    await page.locator('dialog.psettings a[href="./network-access"]').waitFor()
    await page.keyboard.press("Escape")
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("open pluto project toml editor")))
    const project = page.locator("dialog.pluto-project_toml")
    await project.waitFor()
    assert.match(await project.innerText(), /external_telemetry=false/)
    assert(await project.locator(".final button").last().isDisabled())
    await page.keyboard.press("Escape")
    const availability = response("ai-status")
    await edit("x = (")
    assert.equal(await (await availability).json(), false)
    await edit("7 * 7")
    await page.locator("pluto-output").filter({ hasText: "49" }).first().waitFor()
    const file = await page.evaluate(async () => {
        const id = new URL(location.href).searchParams.get("id")
        return (await fetch("./notebookfile?id=" + id)).text()
    })
    assert.match(file, /7 \* 7/)
    const counter = response("count")
    await page.evaluate(() => window.idleTick())
    assert.equal((await counter).status(), 204)
    // An expired featured download must leave the preview usable and must
    // never upload an error body as a notebook.
    const id = new URL(page.url()).searchParams.get("id")
    const preview = new URL("edit", base)
    preview.search = new URLSearchParams({
        statefile: new URL("statefile?id=" + id, base).href,
        notebookfile: new URL("network/asset?id=expired", base).href,
        disable_ui: "true",
        pluto_server_url: ".",
    }).toString()
    let uploads = 0
    page.on("request", (req) => {
        if (new URL(req.url()).pathname.endsWith("/notebookupload")) uploads++
    })
    await page.goto(preview.href)
    const runButton = page.locator(".edit_or_run_button").first()
    await runButton.waitFor()
    const failure = page.waitForEvent("dialog")
    page.once("dialog", (dialog) => dialog.dismiss())
    await runButton.click()
    assert.match((await failure).message(), /could not open the notebook/)
    await runButton.waitFor()
    await page.waitForFunction(() => !document.body.classList.contains("loading"))
    assert.equal(uploads, 0)
    assert.deepEqual(page_errors, [])
    assert.deepEqual(unexpected, [])
    for (const op of ["featured", "releases", "gist", "timings", "packages", "ai-status", "count"]) assert(operations.has(op), op)
    console.log("Local browser checks passed", [...operations])
} finally {
    await browser.close()
}
