// A region that scrolls must be reachable with the keyboard (WCAG 2.1.1). Chromium and
// Firefox do this by themselves for some scrollers, but Safari does not, and none of them do
// when the scroller contains something focusable, such as the "more" button of a table.

const SCROLLER_SELECTOR = "table.pluto-table td, table.pluto-table td > div, .raw-html-wrapper > div.markdown"
const MARKER = "data-pluto-scrollable"
// Attributes that commonly change the layout. `tabindex` and `MARKER` must stay out of this
// list, so that our own writes do not wake the observer again.
const LAYOUT_ATTRIBUTES = ["class", "style", "open", "hidden", "width", "height"]
// A changed element can have a whole large table below it, so each batch of changes only looks
// at this many descendants. This keeps an attribute change from costing a full scan.
const DESCENDANT_BUDGET = 1000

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
        // Someone else may have changed our `tabindex` since we set it. Then it is theirs.
        if (element.getAttribute("tabindex") === "0") element.removeAttribute("tabindex")
        element.removeAttribute(MARKER)
    }
}

/**
 * Update the elements whose scrolling can depend on the changed ones: the changed elements,
 * everything between them and the output, and (up to `DESCENDANT_BUDGET`) their descendants.
 *
 * @param {Element} output
 * @param {Set<Element>} changed
 */
const update_around = (output, changed) => {
    const targets = [...changed].filter((target) => output.contains(target))
    /** @type {Set<Element>} */
    const affected = new Set()

    for (const target of targets) {
        for (let element = /** @type {Element?} */ (target); element != null && !affected.has(element); element = element.parentElement) {
            affected.add(element)
            if (element === output) break
        }
    }

    let budget = DESCENDANT_BUDGET
    for (const target of targets) {
        const walker = document.createTreeWalker(target, NodeFilter.SHOW_ELEMENT)
        while (budget > 0 && walker.nextNode() != null) {
            affected.add(/** @type {Element} */ (walker.currentNode))
            budget--
        }
    }

    for (const element of affected) {
        if (element === output || element.hasAttribute(MARKER) || element.matches(SCROLLER_SELECTOR)) update_element(element)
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
    let needs_full_scan = false
    /** @type {Set<Element>} */
    const changed = new Set()

    const schedule = () => {
        timeout ??= setTimeout(() => {
            timeout = null
            if (needs_full_scan) {
                update_element(output)
                output.querySelectorAll(SCROLLER_SELECTOR).forEach(update_element)
            } else {
                update_around(output, changed)
            }
            needs_full_scan = false
            changed.clear()
        }, 200)
    }
    const schedule_full_scan = () => {
        needs_full_scan = true
        schedule()
    }
    /** @param {Event} event */
    const schedule_for_target = (event) => {
        changed.add(/** @type {Element} */ (event.target))
        schedule()
    }

    // True from an attribute change until the next frame has been rendered.
    let attributes_just_changed = false
    const remember_attribute_change = () => {
        if (attributes_just_changed) return
        attributes_just_changed = true
        requestAnimationFrame(() => setTimeout(() => (attributes_just_changed = false)))
    }

    const mutation_observer = new MutationObserver((records) => {
        for (const record of records) {
            if (record.type === "attributes") {
                changed.add(/** @type {Element} */ (record.target))
                remember_attribute_change()
            } else {
                needs_full_scan = true
            }
        }
        schedule()
    })
    mutation_observer.observe(output, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: LAYOUT_ATTRIBUTES })

    let width = null
    const resize_observer = new ResizeObserver((entries) => {
        const new_width = entries[0]?.contentRect.width
        // An attribute change often changes the height of the output, and is already being handled
        // without a full scan. A new width affects every scroller.
        const handled = attributes_just_changed && new_width === width
        width = new_width
        if (!handled) schedule_full_scan()
    })
    resize_observer.observe(output)

    // Images and iframes can change the size of the content when they load, and so can fonts.
    output.addEventListener("load", schedule_full_scan, true)
    document.fonts.addEventListener("loadingdone", schedule_full_scan)
    // A transition or animation reaches its final size long after the attribute change.
    const end_events = ["transitionend", "transitioncancel", "animationend"]
    end_events.forEach((name) => output.addEventListener(name, schedule_for_target))
    // A focused element keeps its `tabindex`, so check it again when focus leaves.
    output.addEventListener("focusout", schedule_for_target)

    return () => {
        clearTimeout(timeout)
        mutation_observer.disconnect()
        resize_observer.disconnect()
        output.removeEventListener("load", schedule_full_scan, true)
        document.fonts.removeEventListener("loadingdone", schedule_full_scan)
        end_events.forEach((name) => output.removeEventListener(name, schedule_for_target))
        output.removeEventListener("focusout", schedule_for_target)
    }
}
