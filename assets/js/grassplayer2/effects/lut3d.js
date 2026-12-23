import Effect from "./_effect"
import { FULLSCREEN_VERTEX, FullscreenTarget, create_fullscreen_pipeline } from "./_fullscreen"

export default class EffectLut3d extends Effect {
    #txt_3dlut_name
    create_settings(el) {
        el.innerHTML = `
<div><span class="lut3d-name">Identity</span></div>
<div><button>Load madVR 3dlut</button></div>
`
        this.#txt_3dlut_name = el.querySelector(".lut3d-name")

        el.querySelector("button").addEventListener("click", () => this.#load_3dlut())
    }

    #pipeline
    #lut3dtexture = null
    #lut3dview = null
    #sampler
    init() {
        super.init()

        const compiled = this.compile(async () => {
            this.#pipeline = await create_fullscreen_pipeline(
                this.device,
                this.create_shader(/* wgsl */ `
@group(0) @binding(0) var inputTexture: texture_2d<f32>;
@group(0) @binding(1) var lutTexture: texture_3d<f32>;
@group(0) @binding(2) var samp: sampler;
${FULLSCREEN_VERTEX}
@fragment
fn fs_main(in: FsVertexOutput) -> @location(0) vec4<f32> {
    let lutSize = f32(textureDimensions(lutTexture).x);

    // sample
    let sample = textureLoad(inputTexture, vec2<i32>(in.pos.xy), 0);

    // convert to limited rgb
    var limited = clamp(sample.rgb, vec3<f32>(0.0), vec3<f32>(1.0));
    limited = mix(vec3(16.0 / 255.0), vec3(235.0 / 255.0), limited);

    // lut
    let lutCoords = mix(vec3(0.5 / lutSize), vec3(1.0 - 0.5 / lutSize), limited);
    let sample_lut = textureSampleLevel(lutTexture, samp, lutCoords, 0.0).rgb;

    return vec4<f32>(sample_lut, sample.a);
}`),
                "rgba16float",
                this.constructor.name,
            )
        })

        if (this.#lut3dtexture == null) {
            const m = 8
            const lut = new Float16Array(m * m * m * 4)

            for (let r = 0; r < m; r++) {
                for (let g = 0; g < m; g++) {
                    for (let b = 0; b < m; b++) {
                        const loc = (b * m * m + g * m + r) * 4
                        lut[loc + 0] = ((r / (m - 1)) * 65535 - 4096) / 56064
                        lut[loc + 1] = ((g / (m - 1)) * 65535 - 4096) / 56064
                        lut[loc + 2] = ((b / (m - 1)) * 65535 - 4096) / 56064
                    }
                }
            }

            this.#generate_3d_texture(lut, m)
        }

        navigator.storage
            .getDirectory()
            .then(root => root.getFileHandle("main.3dlut"))
            .then(handle => handle.getFile())
            .then(file => this.#load_madvr(file, this.get_storage("filename")))
            .catch(err => {
                if (err.name != "NotFoundError") console.error("3dlut: failed to load", err)
            })

        this.#sampler = this.device.createSampler({
            minFilter: "linear",
            magFilter: "linear",
            addressModeU: "clamp-to-edge",
            addressModeV: "clamp-to-edge",
            addressModeW: "clamp-to-edge",
        })

        return compiled
    }

    // Null while the effect is off.
    get lut_view() {
        return this.enabled && this.ready ? this.#lut3dview : null
    }

    #tex_in
    #lut_bound
    #bindgroup
    #target = new FullscreenTarget(this.constructor.name)
    run(encoder, video_time, tex_in, tex_in_res) {
        const tex2 = this.get_texture(tex_in_res, [tex_in])

        if (this.#tex_in != tex_in || this.#lut_bound != this.#lut3dview) {
            this.#tex_in = tex_in
            this.#lut_bound = this.#lut3dview

            this.#bindgroup = this.device.createBindGroup({
                layout: this.#pipeline.getBindGroupLayout(0),
                entries: [
                    { binding: 0, resource: tex_in },
                    { binding: 1, resource: this.#lut3dview },
                    { binding: 2, resource: this.#sampler },
                ],
            })
        }

        const pass = this.#target.begin(encoder, tex2)
        pass.setPipeline(this.#pipeline)
        pass.setBindGroup(0, this.#bindgroup)
        pass.draw(3)
        pass.end()

        return [tex2, tex_in_res]
    }

    #generation = 0
    // Returns whether the texture is in use, i.e. wasn't superseded by a newer one.
    async #generate_3d_texture(data, width, generation = ++this.#generation) {
        const texture = this.device.createTexture({
            label: `lut3d ${width}`,
            size: [width, width, width],
            dimension: "3d",
            format: "rgba16float",
            usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST,
        })

        // A 256^3 LUT is 128 MB, and writing it at once stalls the page: 4 MB per frame instead.
        const slices = 8
        const slice_length = width * width * 4
        for (let z = 0; z < width; z += slices) {
            if (z > 0) await new Promise(requestAnimationFrame)
            if (generation != this.#generation) {
                texture.destroy()
                return false
            }

            this.device.queue.writeTexture(
                { texture, origin: [0, 0, z] },
                data.subarray(z * slice_length, (z + slices) * slice_length),
                { bytesPerRow: width * 4 * 2, rowsPerImage: width },
                [width, width, slices],
            )
        }

        // Replacing a texture without releasing the old one would leak that much VRAM every time a
        // file is loaded.
        const previous = this.#lut3dtexture
        if (previous != null) {
            this.device.queue.onSubmittedWorkDone().then(() => previous.destroy())
        }

        this.#lut3dtexture = texture
        this.#lut3dview = texture.createView()

        return true
    }

    async #load_madvr(file, name) {
        const generation = ++this.#generation
        const worker = new Worker("/assets/grassplayer2/effects/lut3d-worker.js")
        const lut = await new Promise((resolve, reject) => {
            worker.onmessage = e => resolve(e.data)
            worker.onerror = reject
            worker.postMessage(file)
        }).finally(() => worker.terminate())

        if (!(await this.#generate_3d_texture(lut, 256, generation))) return

        console.info("Loaded 3dlut")
        this.renderer.player.create_message("Loaded 3dlut", 1000)
        this.#lut_bound = null
        this.#txt_3dlut_name.textContent = name
        this.on_update()
    }

    async #save_madvr(file) {
        const root = await navigator.storage.getDirectory()
        const handle = await root.getFileHandle("main.3dlut", { create: true })
        const writable = await handle.createWritable()
        await writable.write(file)
        await writable.close()

        this.set_storage("filename", file.name)
        console.info("Saved 3dlut")
        this.renderer.player.create_message("Saved 3dlut", 1000)
    }

    #load_3dlut() {
        const input = document.createElement("input")
        input.type = "file"
        input.accept = ".3dlut"
        input.click()
        input.onchange = async e => {
            const file = e.target.files[0]
            try {
                await this.#load_madvr(file, file.name)
                await this.#save_madvr(file)
            } catch (err) {
                console.error("3dlut: failed to load", err)
            }
        }
    }
}
