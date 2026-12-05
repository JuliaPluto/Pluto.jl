// A region that scrolls must be reachable with the keyboard (WCAG 2.1.1). Chromium and
// Firefox do this by themselves for some scrollers, but Safari does not, and none of them do
// when the scroller contains something focusable, such as the "more" button of a table.

const SCROLLER_SELECTOR = "table.pluto-table td, table.pluto-table td > div, .raw-html-wrapper > div.markdown"
const MARKER = "data-pluto-scrollable"
// Attributes that commonly change the layout. `tabindex` and `MARKER` must stay out of this
// list, so that our own writes do not wake the observer again.
const LAYOUT_ATTRIBUTES = ["class", "style", "open", "hidden", "width", "height"]
// A change can affect a whole large table, so we check the elements below it this many at a
// time, and let the browser do other work in between.
const PIECE_SIZE = 1000
const PIECE_PAUSE_MS = 16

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
 * @param {Element} output
 * @param {Element} element
 */
const update_if_candidate = (output, element) => {
    if (element === output || element.hasAttribute(MARKER) || element.matches(SCROLLER_SELECTOR)) update_element(element)
}

/**
 * Update the changed elements and everything between them and the output.
 *
 * @param {Element} output
 * @param {Element[]} changed
 */
const update_with_ancestors = (output, changed) => {
    /** @type {Set<Element>} */
    const affected = new Set()
    for (const target of changed) {
        for (let element = /** @type {Element?} */ (target); element != null && !affected.has(element); element = element.parentElement) {
            affected.add(element)
            if (element === output) break
        }
    }
    affected.forEach((element) => update_if_candidate(output, element))
}

/**
 * Checks the descendants of changed elements, `PIECE_SIZE` elements per task.
 *
 * @param {Element} output
 */
const check_in_pieces = (output) => {
    const walk = (/** @type {Element} */ root) => ({ walker: document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT), again: false })
    /** @type {Map<Element, ReturnType<typeof walk>>} */
    const queue = new Map()
    let timeout = null

    const check_piece = () => {
        timeout = null
        let budget = PIECE_SIZE
        for (const [root, entry] of queue) {
            let done = !output.contains(root)
            while (!done && budget > 0) {
                const element = /** @type {Element?} */ (entry.walker.nextNode())
                if (element == null) {
                    done = true
                } else {
                    update_if_candidate(output, element)
                    budget--
                }
            }
            if (!done) break
            queue.delete(root)
            if (entry.again) queue.set(root, walk(root))
        }
        if (queue.size > 0) timeout = setTimeout(check_piece, PIECE_PAUSE_MS)
    }
    const cancel = () => {
        clearTimeout(timeout)
        timeout = null
        queue.clear()
    }

    return {
        /** @param {Element} root */
        add: (root) => {
            const entry = queue.get(root)
            // Starting over would never reach the end of an element that keeps changing, so
            // finish this walk first, and then walk once more.
            if (entry == null) queue.set(root, walk(root))
            else if (entry.walker.currentNode !== root) entry.again = true
        },
        start: () => {
            if (timeout == null) check_piece()
        },
        cancel,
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
    const pieces = check_in_pieces(output)

    const schedule = () => {
        timeout ??= setTimeout(() => {
            timeout = null
            if (needs_full_scan) {
                pieces.cancel()
                update_element(output)
                output.querySelectorAll(SCROLLER_SELECTOR).forEach(update_element)
            } else {
                const targets = [...changed].filter((target) => output.contains(target))
                update_with_ancestors(output, targets)
                // The output includes all other targets.
                const roots = changed.has(output) ? [output] : targets
                roots.forEach(pieces.add)
                pieces.start()
            }
            needs_full_scan = false
            changed.clear()
        }, 200)
    }
    const schedule_full_scan = () => {
        needs_full_scan = true
        schedule()
    }
    /** @param {Element} target */
    const schedule_changed = (target) => {
        changed.add(target)
        schedule()
    }
    /** @param {Event} event */
    const schedule_event_target = (event) => schedule_changed(/** @type {Element} */ (event.target))

    const mutation_observer = new MutationObserver((records) => {
        for (const record of records) {
            if (record.type === "attributes") schedule_changed(/** @type {Element} */ (record.target))
            else schedule_full_scan()
        }
    })
    mutation_observer.observe(output, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: LAYOUT_ATTRIBUTES })

    let width = null
    const resize_observer = new ResizeObserver((entries) => {
        const new_width = entries[0]?.contentRect.width
        // A new width is checked at once. A new height can come from anywhere in the output, often
        // from an attribute change, so then everything is checked, but in pieces.
        if (new_width === width) schedule_changed(output)
        else schedule_full_scan()
        width = new_width
    })
    resize_observer.observe(output)

    // Images and iframes can change the size of the content when they load, and so can fonts.
    output.addEventListener("load", schedule_full_scan, true)
    document.fonts.addEventListener("loadingdone", schedule_full_scan)
    // A transition or animation reaches its final size long after the attribute change.
    const end_events = ["transitionend", "transitioncancel", "animationend"]
    end_events.forEach((name) => output.addEventListener(name, schedule_event_target))
    // A focused element keeps its `tabindex`, so check it again when focus leaves.
    output.addEventListener("focusout", schedule_event_target)

    return () => {
        clearTimeout(timeout)
        pieces.cancel()
        mutation_observer.disconnect()
        resize_observer.disconnect()
        output.removeEventListener("load", schedule_full_scan, true)
        document.fonts.removeEventListener("loadingdone", schedule_full_scan)
        end_events.forEach((name) => output.removeEventListener(name, schedule_event_target))
        output.removeEventListener("focusout", schedule_event_target)
    }
}
