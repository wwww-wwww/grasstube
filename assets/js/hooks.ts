import { ViewHook } from "phoenix_live_view"
import GrassPlayer from "./grassplayer2/grassplayer2"
import ReadyCheck from "./ready_check"
import fileinfo from "./fileinfo"

const state = new (class state {
    player: GrassPlayer | null = null
    chat: ((data: any) => void) | null = null
})()

function pad(n: number, width: number) {
    return n.toString().padStart(width, "0")
}

function seconds_to_hms(seconds: number, hide_hours = false) {
    seconds = Math.round(seconds)
    const hours = Math.floor(seconds / 3600)
    const minutes = Math.floor(seconds / 60) % 60
    seconds = seconds % 60
    if (hide_hours && hours <= 0) return `${pad(minutes, 2)}:${pad(seconds, 2)}`
    return `${pad(hours, 2)}:${pad(minutes, 2)}:${pad(seconds, 2)}`
}

class video extends ViewHook {
    private ping_interval: any = null
    private ready_check: ReadyCheck | null = null
    private messages_interval: any = null
    private last_ping = 0
    private latency_rtt = 0

    ping() {
        const ping_time = performance.now()
        this.pushEvent("ping", {}, () => {
            this.last_ping = performance.now() - ping_time
            this.latency_rtt = this.last_ping * 0.25 + (this.latency_rtt || this.last_ping) * 0.75
        })
    }

    mounted() {
        const controls = this.el.hasAttribute("controls")
        const player = new GrassPlayer(this.el)
        player.fullscreen_element = document.querySelector(".RoomLive")!
        player.set_controls(controls)

        state.player = player

        let messages: any[] = []

        this.handleEvent("video_set", data => {
            console.info("video_set", data)
            player.set_video(data.type, data.video_url, data.subtitles_url)
            messages = data.messages
        })

        this.handleEvent("video_playing", data => {
            console.info("video_playing", data)
            if (data.playing != player.playing()) {
                player.create_message(data.playing ? "Play" : "Pause", 1000)
                player.auto_set_playing(data.playing)
            }
        })

        this.handleEvent("video_time", data => {
            console.info("video_time", data)
            const t = data.time + Math.min(this.latency_rtt / 1000, 1)
            player.create_message(seconds_to_hms(data.time, true), 1000)
            player.auto_seek(t)
            player.set_catchup(t, performance.now())
        })

        this.handleEvent("video_sync", data => {
            console.info("video_sync", data)
            const playing = player.playing()

            if (data.playing != playing) {
                player.create_message(data.playing ? "Play" : "Pause", 1000)
                player.auto_set_playing(data.playing)
            }

            if (!data.playing) {
                player.auto_seek(data.time)
                return
            }

            const t = data.time + Math.min(this.latency_rtt / 1000, 1)

            if (t >= player.duration()) return

            const diff = Math.abs(t - player.current_time())
            if (data.playing != playing && diff > 0.1) {
                player.auto_seek(t)
            } else if (diff > 5) {
                player.auto_seek(t)
            }

            player.set_catchup(t, performance.now())
        })

        const ready_check = new ReadyCheck(this, this.el)
        this.ready_check = ready_check

        this.handleEvent("video_ready", data => {
            console.info("video_ready", data)
            ready_check.update(data)
        })

        this.handleEvent("video_ready_finish", () => {
            console.info("video_ready_finish")
            ready_check.finish()
        })

        this.handleEvent("video_ready_fail", data => {
            console.info("video_ready_fail", data)
            ready_check.finish()
        })

        player.on_control_playing = playing => {
            this.pushEvent("video_playing", { playing: playing, offset: -this.latency_rtt / 1000 })
        }

        player.on_control_seek = t => {
            this.pushEvent("video_seek", { time: t })
        }

        player.on_control_next = () => {
            this.pushEvent("video_next", {})
        }

        let last_buffered = 0
        player.on_buffer_end = buffered => {
            if (buffered == last_buffered) return
            last_buffered = buffered
            this.pushEvent("buffered", { buffered: buffered })
        }

        this.ping()
        this.ping_interval = setInterval(() => this.ping(), 2000)

        let timers: number[] = []
        const schedule_messages = () => {
            messages.forEach(message => {
                const diff = message.time - player.current_time()
                if (diff > 0 && diff < 1) {
                    timers.push(setTimeout(() => state.chat?.(message), diff * 1000))
                }
            })
        }

        const reset_messages = (playing: boolean) => {
            clearInterval(this.messages_interval)
            timers.forEach(t => clearTimeout(t))
            timers = []
            if (playing) {
                schedule_messages()
                this.messages_interval = setInterval(() => schedule_messages(), 1000)
            }
        }

        player.on_playing = playing => {
            reset_messages(playing)
        }

        player.on_seek = t => {
            reset_messages(player.playing())
        }
    }

    destroyed() {
        this.ready_check?.destroy()
        clearInterval(this.ping_interval)
        clearInterval(this.messages_interval)
        state.player!.destroy()
    }
}

class modal_fullscreen extends ViewHook {
    mounted() {
        const chk: HTMLInputElement = document.getElementById(
            this.el.getAttribute("chk")!,
        ) as HTMLInputElement
        this.el.addEventListener("click", e => {
            if (e.target == this.el) {
                chk.checked = false
            }
        })

        this.el.querySelector(".close")!.addEventListener("click", () => {
            chk.checked = false
        })
    }
}

const video_exts = [".mp4", ".webm"]
async function scan(url: URL) {
    return fetch(url.toString())
        .then(res => res.text())
        .then(async t => {
            const doc = document.createElement("div")
            doc.innerHTML = t
            const urls = [...doc.getElementsByTagName("a")]
                .map(x => x.getAttribute("href") || "")
                .map(x => new URL(x, url))
                .filter(x => x.href.startsWith(url.href))

            const files = urls.filter(x => !x.href.endsWith("/"))
            let folders: any = urls.filter(x => x.href.endsWith("/"))
            folders = await Promise.all(folders.map(async (f: any) => [f, await scan(f)]))

            return { folders, files }
        })
}

function build_tree(m: any, root: HTMLElement, tree: any) {
    tree.folders.forEach((f: any) => {
        const el = document.createElement("div")
        el.className = "folder"
        root.appendChild(el)

        el.innerHTML = `
            <div class="header"><button class="refresh"></button><span>${f[0]}</span></div>
            <div class="body"></div>
        `

        el.querySelector(".header")!.addEventListener("click", e => {
            if ((e.target! as HTMLElement).tagName == "BUTTON") return
            el.classList.toggle("uncollapsed", !el.classList.contains("uncollapsed"))
        })

        const body: HTMLElement = el.querySelector(".body")!
        el.querySelector(".refresh")!.addEventListener("click", () => {
            scan(new URL(f[0])).then(r => {
                body.innerHTML = ""
                build_tree(m, body, r)
            })
        })

        build_tree(m, body, f[1])
    })

    tree.files
        .filter((x: URL) =>
            video_exts.some(e => x.pathname.split("/").pop()!.toLowerCase().endsWith(e)),
        )
        .forEach((f: any) => {
            let subtitles_url: string | null = f.href.split(".").slice(0, -1).join(".") + ".ass"
            if (tree.files.filter((x: URL) => x.href == subtitles_url).length == 0) {
                subtitles_url = null
            }

            const file = document.createElement("div")
            file.className = "file"
            file.classList.toggle("have_subtitle", !!subtitles_url)
            root.appendChild(file)
            file.innerHTML = `<button class="add"></button><span>${decodeURIComponent(f.pathname.split("/").pop())}</span>`
            file.querySelector(".add")!.addEventListener("click", () => {
                m.pushEvent("playlist_add", { video_url: f.href, subtitles_url: subtitles_url })
            })
        })
}

class media_directories extends ViewHook {
    mounted() {
        const chk = document.getElementById("chk_show_playlist_form")! as HTMLInputElement
        this.el.querySelector(".top > .close")!.addEventListener("click", () => {
            chk.checked = false
        })
        const directories = JSON.parse(this.el.getAttribute("directories")!)
        Promise.all(directories.map(async (url: string) => [url, await scan(new URL(url))])).then(
            folders => build_tree(this, this.el.querySelector(".list")!, { files: [], folders }),
        )
        this.el.addEventListener("click", e => {
            if (e.target == this.el) {
                chk.checked = false
            }
        })
    }
}

class poll_form extends ViewHook {
    mounted() {
        const options = this.el.querySelector(".options")!
        const update_names = () => {
            Array.from(options.getElementsByTagName("input")).forEach((x: any, i) => {
                x.name = i
            })
        }

        this.el.querySelector(".btn-add-option")!.addEventListener("click", () => {
            const option = document.createElement("div")
            option.className = "option"
            options.appendChild(option)
            option.innerHTML = `
            <input placeholder="Option" aria-label="Option" autocomplete="off"/>
            <button type="button" class="icon close" aria-label="Remove option"></button>
            `
            update_names()
            option.querySelector("button")!.addEventListener("click", () => {
                options.removeChild(option)
                update_names()
            })
            option.querySelector("input")!.focus()
        })
    }
}

class chat extends ViewHook {
    send_message(message: string) {
        this.pushEvent("send_message", { message: message })
    }

    mounted() {
        const input: HTMLInputElement = this.el.querySelector(".message-input")!
        const emotes: HTMLElement = this.el.querySelector(".emotes")!
        const messages: HTMLElement = this.el.querySelector(".messages")!
        const keybinds: Record<string, string> = JSON.parse(this.el.getAttribute("keybinds")!)

        document.addEventListener("keydown", (e: KeyboardEvent) => {
            if ((e.target as HTMLElement).tagName == "INPUT") return
            if (e.key == "Enter") {
                e.preventDefault()
                input.classList.toggle("visible", true)
                input.focus()
            }
        })

        input.addEventListener("keydown", (e: KeyboardEvent) => {
            if (e.key == "Escape") {
                e.preventDefault()
                input.value = ""
                input.classList.toggle("visible", false)
                emotes.classList.toggle("visible", false)
            }

            if (e.key == "Enter") {
                e.preventDefault()
                this.send_message(input.value)
                input.value = ""
                input.classList.toggle("visible", false)
                emotes.classList.toggle("visible", false)
            }
        })

        let title_notifying = false
        let original_title = document.title
        let unread_messages = 0

        window.addEventListener("focus", () => {
            unread_messages = 0
            document.title = original_title
            title_notifying = false
        })

        const on_chat = (data: any) => {
            const el = document.createElement("div")
            el.classList.toggle("message", true)
            messages.prepend(el)
            el.innerHTML = `<span class="time">[${data.time}]</span><span><span>${data.sender}</span>:</span>${data.html}`
            setTimeout(() => {
                el.classList.toggle("visible", false)
            }, 5000)

            const opts = data.opts || {}

            if (opts.notify && !document.hasFocus()) {
                unread_messages++

                if (!title_notifying) {
                    original_title = document.title
                    title_notifying = true
                }

                document.title = `${unread_messages} • ${original_title}`
            }

            if (opts.effect == "bullet") {
                const el = document.createElement("div")
                el.innerHTML = data.html
                el.className = "bullet"
                el.style.top = `${Math.random() * 100}%`
                messages.appendChild(el)

                setTimeout(() => {
                    messages.removeChild(el)
                }, 5000)
            }

            if (opts.effect == "notify") {
                state.player?.create_message(data.html, 10000)
            }
        }

        this.handleEvent("message", on_chat)

        state.chat = on_chat

        document.addEventListener("keydown", e => {
            if ((e.target as HTMLElement).tagName == "INPUT") return

            if (e.key == "e") {
                e.preventDefault()
                emotes.classList.toggle("visible")
            }
            if (e.key in keybinds) {
                e.preventDefault()
                this.send_message(keybinds[e.key])
            }
        })

        Array.from(emotes.getElementsByClassName("emote")).forEach(e => {
            e.addEventListener("click", () => {
                if (input.classList.contains("visible")) {
                    input.value += `:${e.getAttribute("name")}: `
                    input.focus()
                } else {
                    this.send_message(`:${e.getAttribute("name")}:`)
                    emotes.classList.toggle("visible", false)
                }
            })
        })
    }
}

class playlist extends ViewHook {
    mounted() {
        const playlist_top = this.el.children[0]
        const playlist_bottom = this.el.children[1]

        let off_y = 0
        let row: HTMLElement | null = null

        const glide = { duration: 200, easing: "cubic-bezier(0.1, 0.9, 0.2, 1)" }
        const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches

        const move = (insert: () => void) => {
            const others = [...this.el.querySelectorAll<HTMLElement>("tr")].filter(r => r != row)
            const before = new Map(others.map(r => [r, r.getBoundingClientRect().y]))
            insert()
            if (reduced()) return
            for (const r of others) {
                const dy = before.get(r)! - r.getBoundingClientRect().y
                if (!dy) continue
                r.getAnimations().forEach(a => a.cancel())
                // Re-measured: cancelling jumps it to its new place
                const from = before.get(r)! - r.getBoundingClientRect().y
                r.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], glide)
            }
        }

        this.el.addEventListener("pointerdown", e => {
            if (e.button != 0) return

            if (
                (e.target! as HTMLElement).tagName == "INPUT" ||
                (e.target! as HTMLElement).tagName == "BUTTON" ||
                (e.target! as HTMLElement).tagName == "A"
            ) {
                return
            }

            row = (e.target! as HTMLElement).closest("tr")
            if (!row) return
            e.preventDefault()
            this.el.setPointerCapture(e.pointerId)

            row.classList.toggle("grabbing", true)

            off_y = e.clientY - row.getBoundingClientRect().y
        })

        this.el.addEventListener("pointermove", (e: PointerEvent) => {
            if (!this.el.hasPointerCapture(e.pointerId)) return
            if (!row) return

            const page_y = e.clientY - off_y
            row.style.transform = ""

            const row_table = row.closest("table")

            const prev =
                row.previousElementSibling ||
                (row_table != playlist_top && [...playlist_top.querySelectorAll("tr")].at(-1))
            const next =
                row.nextElementSibling ||
                (row_table != playlist_bottom && playlist_bottom.querySelector("tr"))

            if (prev && prev != row) {
                if (page_y < prev.getBoundingClientRect().y) {
                    move(() => prev.insertAdjacentElement("beforebegin", row!))
                }
            }

            if (next && next != row) {
                if (page_y > next.getBoundingClientRect().y) {
                    move(() => next.insertAdjacentElement("afterend", row!))
                }
            }

            row.style.transform = `translateY(${page_y - row.getBoundingClientRect().y}px)`
        })

        this.el.addEventListener("pointerup", (e: PointerEvent) => {
            if (!this.el.hasPointerCapture(e.pointerId)) return
            this.el.releasePointerCapture(e.pointerId)
            if (!row) return

            const dropped = row.style.transform
            row.style.transform = ""
            row.classList.toggle("grabbing", false)
            if (dropped && !reduced()) row.animate([{ transform: dropped }, { transform: "none" }], glide)
            const elements = [...playlist_bottom.querySelectorAll("tr")].concat([
                ...playlist_top.querySelectorAll("tr"),
            ])

            const order = elements.map((v, i) => [i, v.getAttribute("video_id")])

            this.pushEvent("playlist_order", order)
        })
    }
}

export default { video, modal_fullscreen, media_directories, poll_form, chat, playlist, fileinfo }
