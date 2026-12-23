let leaving = null
let skipSlide = false
export const skipNextSlide = () => (skipSlide = true)
function pageSlideOut(href) {
    if (skipSlide) return (skipSlide = false, leaving = null)
    const main = document.querySelector("[data-phx-main] main")
    leaving = null
    if (!main || matchMedia("(prefers-reduced-motion: reduce)").matches) return
    const to = new URL(href, location.href)
    const map = headSlide.map()
    const dir = headSlide.between(headSlide.current(map), headSlide.placeOf(to.pathname, map), false)
    if (!dir) return
    // Ids kept for styles; appended last, so getElementById still finds the new page's
    const wrap = Object.assign(document.createElement("div"), { className: main.parentElement.className, inert: true })
    wrap.classList.add("page-leaving")
    wrap.setAttribute("aria-hidden", "true")
    const clone = main.cloneNode(true)
    for (const el of clone.querySelectorAll("[data-phx-session], [phx-hook]"))
        for (const a of ["data-phx-session", "data-phx-static", "data-phx-parent-id", "phx-hook"]) el.removeAttribute(a)
    wrap.append(clone)
    const olds = [main, ...main.querySelectorAll("*")], copies = [clone, ...clone.querySelectorAll("*")]
    const scrolls = olds.flatMap((el, i) => el.scrollTop || el.scrollLeft ? [[copies[i], el.scrollTop, el.scrollLeft]] : [])
    leaving = { wrap, dir, rect: main.getBoundingClientRect(), scrolls, t: Date.now() }
}
window.addEventListener("phx:page-loading-start", e => e.detail.kind === "redirect" && pageSlideOut(e.detail.to))
// Back/Forward between live pages fires no page-loading-start
window.addEventListener("phx:navigate", e => e.detail.pop && !e.detail.patch && pageSlideOut(e.detail.href))

function bezier(x1, y1, x2, y2) {
    const at = (a, b, t) => 3 * a * t * (1 - t) ** 2 + 3 * b * t * t * (1 - t) + t ** 3
    return x => {
        let lo = 0, hi = 1
        for (let i = 0; i < 20; i++) {
            const mid = (lo + hi) / 2
            if (at(x1, x2, mid) < x) lo = mid
            else hi = mid
        }
        return at(y1, y2, (lo + hi) / 2)
    }
}
// Keep in step with $panorama-easing, $panorama-duration and $slide-distance
export const panorama = bezier(0.1, 0.9, 0.2, 1)
const slideMs = 400, slidePx = 80

// Per frame, not CSS or animate(): Firefox draws animated transforms with heavier, shifted text
function slide(apply, { x, opacity, ms = slideMs, fadeMs = ms, fadeEase = panorama }, done) {
    const t0 = performance.now()
    let stopped = false
    const frame = now => {
        if (stopped) return
        const t = Math.min(1, (now - t0) / ms), f = Math.min(1, (now - t0) / fadeMs)
        if (t >= 1) return apply(""), done?.()
        apply(`transform:translateX(${x[0] + (x[1] - x[0]) * panorama(t)}px);` +
            `opacity:${opacity[0] + (opacity[1] - opacity[0]) * fadeEase(f)}`)
        requestAnimationFrame(frame)
    }
    frame(t0)
    return () => (stopped = true)
}

let stopMainSlide = null
function slideMain(dir) {
    const root = document.documentElement
    root.dataset.slideScript = ""
    const from = dir === "left" ? -slidePx : slidePx
    // Not inline: LiveView patches reset main's style
    const sheet = document.getElementById("page-slide") ??
        Object.assign(document.head.appendChild(document.createElement("style")), { id: "page-slide" })
    clearTimeout(headSlide.timer) // would cut this short
    stopMainSlide?.()
    stopMainSlide = slide(css => (sheet.textContent = css && `[data-phx-main]>main{${css}}`), { x: [from, 0], opacity: [0, 1] }, () => {
        delete root.dataset.slide
        delete root.dataset.slideScript
    })
    return from
}
if (document.documentElement.dataset.slide) slideMain(document.documentElement.dataset.slide)

export function pageSlideIn(main) {
    const l = leaving
    leaving = null
    if (!l || !main || Date.now() - l.t > 10000 || !headSlide.start(l.dir)) return
    const { wrap, rect } = l
    for (const [k, v] of Object.entries({ left: rect.left, top: rect.top, width: rect.width, height: rect.height }))
        wrap.style.setProperty(`--leave-${k}`, `${v}px`)
    document.body.append(wrap)
    for (const [el, top, left] of l.scrolls) [el.scrollTop, el.scrollLeft] = [top, left]
    // The new header mounts before LiveView swaps its page in
    const go = () => {
        if (!main.isConnected) return Date.now() - l.t < 10000 ? requestAnimationFrame(go) : wrap.remove()
        const from = slideMain(l.dir)
        const clone = wrap.firstElementChild
        slide(css => (clone.style.cssText = css), { x: [0, -from], opacity: [1, 0], fadeMs: slideMs / 2, fadeEase: t => t }, () => wrap.remove())
    }
    go()
}

export const PageSlide = {
    mounted() {
        // The last header's, published as it went: its destroyed() comes after this mounts
        if (headMenu.shownCurrent) headMenu.from(headMenu.shownCurrent, this.el)
        this.publish()
        const main = this.el.parentElement?.nextElementSibling
        pageSlideIn(main?.tagName === "MAIN" ? main : null)
    },
    updated() {
        this.publish()
    },
    publish() {
        headMenu.shownCurrent = headMenu.current()
    },
}
