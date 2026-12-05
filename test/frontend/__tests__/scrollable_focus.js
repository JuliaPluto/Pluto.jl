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

    // Each of these reveals a table with far more elements than are checked in one go.
    const expect_reveal = async (/** @type {string} */ last, /** @type {() => Promise<any>} */ show, /** @type {() => Promise<any>} */ hide) => {
        await expect_tabindex(last, null)
        await show()
        await expect_tabindex(last, "0")
        await hide()
        await expect_tabindex(last, null)
    }

    it("reaches the end of a large revealed element while the output keeps its size", async () => {
        const before = await output_size("#sf-reveal-fixed")
        await expect_reveal(
            "#sf-fixed-last",
            () => set_attribute("#sf-reveal-fixed", "style", ""),
            () => set_attribute("#sf-reveal-fixed", "style", "display: none")
        )
        expect(await output_size("#sf-reveal-fixed")).toEqual(before)
    })

    it("reaches the end of a large revealed element that makes the output grow", async () => {
        await expect_reveal(
            "#sf-grow-last",
            () => set_attribute("#sf-reveal-grow", "style", ""),
            () => set_attribute("#sf-reveal-grow", "style", "display: none")
        )
    })

    it("finds what a change reveals elsewhere in the output, if the output grows", async () => {
        await expect_reveal(
            "#sf-sibling-last",
            () => set_attribute("#sf-reveal-sibling", "class", "sf-open"),
            () => set_attribute("#sf-reveal-sibling", "class", null)
        )
    })

    // Counts layout reads on the cells of the large table: in total, and the most in one task.
    const count_large_table_reads = () =>
        page.evaluate(() => {
            const installed = window["sf_reads"] != null
            window["sf_reads"] = { total: 0, task: 0, most_in_one_task: 0 }
            if (installed) return
            const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, "scrollWidth")
            Object.defineProperty(Element.prototype, "scrollWidth", {
                ...descriptor,
                get() {
                    if (this.closest("#sf-large") != null) {
                        const reads = window["sf_reads"]
                        if (reads.task === 0) setTimeout(() => (reads.task = 0))
                        reads.total++
                        reads.most_in_one_task = Math.max(reads.most_in_one_task, ++reads.task)
                    }
                    return descriptor.get.call(this)
                },
            })
        })
    const large_table_reads = () => page.evaluate(() => window["sf_reads"].total)
    const most_reads_in_one_task = () => page.evaluate(() => window["sf_reads"].most_in_one_task)
    // Long enough to check the whole large table in pieces.
    const settle_large = () => new Promise((resolve) => setTimeout(resolve, 1500))
    // A full scan reads each of the 5000 cells and the 5000 elements in them.
    const FULL_SCAN = 10000
    const ONE_PIECE = 1100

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

    it("checks a large table in pieces when a style change makes the output taller", async () => {
        await count_large_table_reads()
        const cell = "#sf-large tr:nth-child(600) td:nth-child(3)"
        const before = await output_size("#sf-large")

        await page.$eval(`${cell} div`, (el) => /** @type {HTMLElement} */ (el.style.height = "200px"))
        await settle_large()
        expect((await output_size("#sf-large"))[1]).toBeGreaterThan(before[1])
        expect(await large_table_reads()).toBeGreaterThanOrEqual(FULL_SCAN)
        expect(await most_reads_in_one_task()).toBeLessThan(ONE_PIECE)
    })

    it("scans again when the output gets a different width", async () => {
        await count_large_table_reads()
        await page.setViewport({ width: 700, height: 600 })
        await settle()
        expect(await large_table_reads()).toBeGreaterThan(5000)
    })

    it("checks the whole large table in pieces when the table changes", async () => {
        await count_large_table_reads()
        await set_attribute("#sf-large", "class", "pluto-table sf-changed")
        await settle_large()
        expect(await large_table_reads()).toBeGreaterThanOrEqual(FULL_SCAN)
        // Once, not over and over.
        expect(await large_table_reads()).toBeLessThan(FULL_SCAN + 100)
        expect(await most_reads_in_one_task()).toBeLessThan(ONE_PIECE)
    })

    it("gets to the end of a large table that keeps changing", async () => {
        await page.addStyleTag({ content: ".sf-widen-last tr:last-child td:last-child div { width: 1000px !important; }" })
        await count_large_table_reads()
        const last = "#sf-large tr:last-child td:last-child"
        await set_attribute("#sf-large", "class", "pluto-table sf-widen-last")
        // Change the table again and again, faster than it can be checked.
        await page.evaluate(() => {
            let i = 0
            window["sf_churn"] = setInterval(() => document.querySelector("#sf-large").classList.toggle("sf-noise", i++ % 2 === 0), 50)
        })
        await expect_tabindex(last, "0")
        await page.evaluate(() => clearInterval(window["sf_churn"]))
        expect(await most_reads_in_one_task()).toBeLessThan(ONE_PIECE)
        await set_attribute("#sf-large", "class", "pluto-table")
        await expect_tabindex(last, null)
        await settle_large()
        const reads = await large_table_reads()
        await settle()
        expect(await large_table_reads()).toBe(reads)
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
