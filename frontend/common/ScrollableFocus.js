// A region that scrolls must be reachable with the keyboard (WCAG 2.1.1). Chromium and
// Firefox do this by themselves for some scrollers, but Safari does not, and none of them do
// when the scroller contains something focusable, such as the "more" button of a table.

const SCROLLER_SELECTOR = "table.pluto-table td, table.pluto-table td > div, .raw-html-wrapper > div.markdown"
const MARKER = "data-pluto-scrollable"

/** @param {Element} element */
const is_scrolling = (element) => {
    const overflows_x = element.scrollWidth > element.clientWidth + 1
    const overflows_y = element.scrollHeight > element.clientHeight + 1
    // Most elements do not overflow, so only then ask for the (more expensive) computed style.
    if (!overflows_x && !overflows_y) return false
    const style = getComputedStyle(element)
    const scrolls = (overflow) => overflow === "auto" || overflow === "scroll"
    return (overflows_x && scrolls(style.overflowX)) || (overflows_y && scrolls(style.overflowY))
}

/** @param {Element} element */
const update_element = (element) => {
    if (is_scrolling(element)) {
        // Leave elements alone that already have a `tabindex` of their own.
        if (!element.hasAttribute("tabindex")) {
            element.setAttribute("tabindex", "0")
            element.setAttribute(MARKER, "")
        }
    } else if (element.hasAttribute(MARKER) && element !== document.activeElement) {
        element.removeAttribute("tabindex")
        element.removeAttribute(MARKER)
    }
}

/**
 * Keep the scrolling regions of a cell output in the tab order, for as long as they scroll.
 *
 * @param {Element} output
 * @returns {() => void} function that stops watching
 */
export const keep_scrollers_focusable = (output) => {
    let timeout = null
    const schedule = () => {
        timeout ??= setTimeout(() => {
            timeout = null
            update_element(output)
            output.querySelectorAll(SCROLLER_SELECTOR).forEach(update_element)
        }, 200)
    }

    const mutation_observer = new MutationObserver(schedule)
    mutation_observer.observe(output, { childList: true, subtree: true, characterData: true })
    const resize_observer = new ResizeObserver(schedule)
    resize_observer.observe(output)
    // Images and iframes can change the size of the content when they load.
    output.addEventListener("load", schedule, true)
    output.addEventListener("focusout", schedule)

    return () => {
        clearTimeout(timeout)
        mutation_observer.disconnect()
        resize_observer.disconnect()
        output.removeEventListener("load", schedule, true)
        output.removeEventListener("focusout", schedule)
    }
}
