import { skipNextSlide, panorama } from "./page_slide"

// Not a view transition: Firefox stutters clipping its snapshots
export const RoomList = {
    mounted() {
        this.el.addEventListener("click", e => {
            const link = e.target.closest(".tile > a:first-child")
            if (!link || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
            if (matchMedia("(prefers-reduced-motion: reduce)").matches) return
            // Before LiveView's navigate
            e.preventDefault()
            e.stopPropagation()
            this.open(link)
        })
    },

    open(link) {
        const card = link.parentElement
        const page = this.el.closest("[data-phx-main]")
        const r = card.getBoundingClientRect()
        const edges = [r.top, innerWidth - r.right, innerHeight - r.bottom, r.left]

        // Set before the room is swapped in, and not inline: LiveView patches would wipe it
        const clip = document.getElementById("card-clip") ??
            Object.assign(document.head.appendChild(document.createElement("style")), { id: "card-clip" })
        const draw = p => (clip.textContent = p >= 1 ? "" :
            `.RoomLive{clip-path:inset(${edges.map(e => `${e * (1 - p)}px`).join(" ")})}`)
        draw(0)

        const copy = page.cloneNode(true)
        copy.removeAttribute("id")
        for (const el of [copy, ...copy.querySelectorAll("[data-phx-session], [phx-hook], [id]")]) {
            for (const a of ["data-phx-main", "data-phx-session", "data-phx-static", "data-phx-parent-id", "phx-hook"])
                el.removeAttribute(a)
        }
        copy.classList.add("card-leaving")
        copy.inert = true
        copy.setAttribute("aria-hidden", "true")
        const scrolls = [page, ...page.querySelectorAll("*")].flatMap((el, i) => el.scrollTop ? [[i, el.scrollTop]] : [])

        skipNextSlide()
        this.js().navigate(link.getAttribute("href"))

        const t0 = Date.now()
        const start = () => {
            removeEventListener("phx:page-loading-stop", start)
            const room = document.querySelector("[data-phx-main].RoomLive")
            if (!room) return draw(1)
            document.body.append(copy)
            const all = [copy, ...copy.querySelectorAll("*")]
            for (const [i, top] of scrolls) all[i].scrollTop = top
            const begin = performance.now()
            const frame = now => {
                const p = Math.min(1, (now - begin) / 400)
                draw(panorama(p))
                copy.style.opacity = String(1 - Math.min(1, (now - begin) / 200))
                if (p < 1) requestAnimationFrame(frame)
                else copy.remove()
            }
            requestAnimationFrame(frame)
        }
        addEventListener("phx:page-loading-stop", start)
        setTimeout(() => Date.now() - t0 >= 5000 && clip.textContent && (removeEventListener("phx:page-loading-stop", start), draw(1)), 5000)
    },
}
