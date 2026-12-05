import puppeteer from "puppeteer"
import { saveScreenshot, createPage } from "../helpers/common"
import { importNotebook, shutdownCurrentNotebook, setupPlutoBrowser, gotoPlutoMainMenu } from "../helpers/pluto"

describe("scrollable_focus", () => {
    /** @type {import("puppeteer").Browser} */
    let browser = null
    /** @type {import("puppeteer").Page} */
    let page = null

    beforeAll(async () => {
        browser = await setupPlutoBrowser()
        page = await createPage(browser)
        await gotoPlutoMainMenu(page)
        await importNotebook(page, "scrollable_focus.jl")
        await page.waitForSelector("#sf-large tr:nth-child(1000)")
        await settle()
    })
    afterAll(async () => {
        await saveScreenshot(page)
        await shutdownCurrentNotebook(page)
        await page.close()
        await browser.close()
        browser = null
    })

    // Longer than the delay with which `ScrollableFocus.js` batches its updates.
    const settle = () => new Promise((resolve) => setTimeout(resolve, 600))

    const tabindex = (/** @type {string} */ selector) => page.$eval(selector, (el) => el.getAttribute("tabindex"))

    const expect_tabindex = async (/** @type {string} */ selector, /** @type {string?} */ expected) => {
        await page
            .waitForFunction((s, e) => document.querySelector(s).getAttribute("tabindex") === e, { timeout: 3000, polling: 50 }, selector, expected)
            .catch(() => {})
        expect(await tabindex(selector)).toBe(expected)
    }

    const set_attribute = (/** @type {string} */ selector, /** @type {string} */ name, /** @type {string?} */ value) =>
        page.$eval(selector, (el, name, value) => (value == null ? el.removeAttribute(name) : el.setAttribute(name, value)), name, value)

    const set_width = (/** @type {string} */ selector, /** @type {number} */ width) =>
        page.$eval(selector, (el, width) => /** @type {HTMLElement} */ (el.style.width = `${width}px`), width)

    const output_size = (/** @type {string} */ selector) =>
        page.$eval(selector, (el) => {
            const rect = el.closest("pluto-output").getBoundingClientRect()
            return [rect.width, rect.height]
        })

    it("follows a style change on a descendant while the output keeps its size", async () => {
        await expect_tabindex("#sf-box", null)
        const before = await output_size("#sf-box")
        await set_width("#sf-leaf", 3000)
        await expect_tabindex("#sf-box", "0")
        expect(await output_size("#sf-box")).toEqual(before)
        await set_width("#sf-leaf", 50)
        await expect_tabindex("#sf-box", null)
    })

    it("follows a class change on an element between the scroller and the content", async () => {
        await set_attribute("#sf-middle", "class", "sf-wide")
        // The middle element is wide now, but its child is not.
        await expect_tabindex("#sf-box", "0")
        await set_attribute("#sf-middle", "class", null)
        await expect_tabindex("#sf-box", null)
    })

    it("follows <details> opening and closing", async () => {
        await expect_tabindex("#sf-details-box", null)
        await set_attribute("#sf-details", "open", "")
        await expect_tabindex("#sf-details-box", "0")
        await set_attribute("#sf-details", "open", null)
        await expect_tabindex("#sf-details-box", null)
    })

    it("leaves a tabindex of the author alone", async () => {
        await set_width("#sf-own-leaf", 3000)
        await settle()
        expect(await tabindex("#sf-own-box")).toBe("-1")
        await set_width("#sf-own-leaf", 50)
        await settle()
        expect(await tabindex("#sf-own-box")).toBe("-1")

        await set_width("#sf-changed-leaf", 3000)
        await expect_tabindex("#sf-changed-box", "0")
        await set_attribute("#sf-changed-box", "tabindex", "-1")
        await set_width("#sf-changed-leaf", 50)
        await settle()
        expect(await tabindex("#sf-changed-box")).toBe("-1")
    })

    // The transition of this element starts only after the check that the style change itself causes.
    it("checks again when a CSS transition ends", async () => {
        await set_width("#sf-transition-leaf", 3000)
        await settle()
        await expect_tabindex("#sf-transition-box", "0")
        await set_width("#sf-transition-leaf", 50)
        await new Promise((resolve) => setTimeout(resolve, 500))
        expect(await tabindex("#sf-transition-box")).toBe("0")
        await expect_tabindex("#sf-transition-box", null)
    })

    it("updates nested scrollers", async () => {
        await set_width("#sf-nested-leaf", 3000)
        await expect_tabindex("#sf-nested-cell", "0")
        await expect_tabindex("#sf-nested-box", "0")
        await set_width("#sf-nested-leaf", 50)
        await expect_tabindex("#sf-nested-cell", null)
        await expect_tabindex("#sf-nested-box", null)
    })

    it("checks again when a font has loaded", async () => {
        await expect_tabindex("#sf-font-box", null)
        await page.evaluate(async () => {
            const font = new FontFace("sf-font", "url(https://cdn.jsdelivr.net/gh/cormullion/juliamono@0.062/webfonts/JuliaMono-RegularLatin.woff2)")
            document.fonts.add(font)
            await font.load()
        })
        await expect_tabindex("#sf-font-box", "0")
    })

    // Counts layout reads on the cells of the large table, to catch a return to full scans.
    const count_large_table_reads = () =>
        page.evaluate(() => {
            const installed = window["sf_reads"] != null
            window["sf_reads"] = 0
            if (installed) return
            const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth")
            Object.defineProperty(Element.prototype, "scrollWidth", {
                ...descriptor,
                get() {
                    if (this.closest("#sf-large") != null) window["sf_reads"]++
                    return descriptor.get.call(this)
                },
            })
        })
    const large_table_reads = () => page.evaluate(() => window["sf_reads"])

    it("does not scan a large table when one cell changes", async () => {
        await count_large_table_reads()
        const cell = "#sf-large tr:nth-child(500) td:nth-child(3)"

        await set_width(`${cell} div`, 1000)
        await expect_tabindex(cell, "0")
        await settle()
        expect(await large_table_reads()).toBeLessThan(10)

        await set_width(`${cell} div`, 40)
        await expect_tabindex(cell, null)
        await settle()
        expect(await large_table_reads()).toBeLessThan(20)
    })

    it("does not scan a large table when a style change makes the output taller", async () => {
        await count_large_table_reads()
        const cell = "#sf-large tr:nth-child(600) td:nth-child(3)"
        const before = await output_size("#sf-large")

        await page.$eval(`${cell} div`, (el) => /** @type {HTMLElement} */ (el.style.height = "200px"))
        await settle()
        expect((await output_size("#sf-large"))[1]).toBeGreaterThan(before[1])
        expect(await large_table_reads()).toBeLessThan(10)
    })

    it("scans again when the output gets a different width", async () => {
        await count_large_table_reads()
        await page.setViewport({ width: 700, height: 600 })
        await settle()
        expect(await large_table_reads()).toBeGreaterThan(5000)
    })

    it("does a bounded amount of work when the whole large table changes", async () => {
        await count_large_table_reads()
        await set_attribute("#sf-large", "class", "pluto-table sf-changed")
        await settle()
        const reads = await large_table_reads()
        expect(reads).toBeGreaterThan(0)
        // A full scan would read each of the 5000 cells and the 5000 elements in them.
        expect(reads).toBeLessThan(1100)
    })

    it("does not react to its own attribute changes", async () => {
        await count_large_table_reads()
        await set_width("#sf-large tr:nth-child(2) td:nth-child(2) div", 1000)
        await expect_tabindex("#sf-large tr:nth-child(2) td:nth-child(2)", "0")
        await settle()
        const reads = await large_table_reads()
        await settle()
        expect(await large_table_reads()).toBe(reads)
    })
})
