import RendererWebGPU from "../renderer/rendererwebgpu"

export default class Effect {
    renderer
    device
    desc

    force = false
    enabled = false
    initialized = false
    // Whether run() can be called; false while pipelines are compiling.
    ready = false
    on_update: any = null
    constructor(renderer: RendererWebGPU) {
        this.renderer = renderer
        this.device = renderer.device!
        this.desc = { label: this.constructor.name }
    }

    get_storage(name: string) {
        return window.localStorage.getItem(`effect-${this.constructor.name}-${name}`)
    }

    set_storage(name: string, value: string | number) {
        window.localStorage.setItem(`effect-${this.constructor.name}-${name}`, value.toString())
    }

    get_texture(dims: [number, number], not = []) {
        return this.renderer.get_texture(dims, not)
    }

    create_settings(el: HTMLElement) {
        console.log(`${this.constructor.name}.create_settings not implemented`)
    }

    async init(): Promise<void> {
        this.initialized = true
    }

    /**
     * Runs `create`, which must only use the create*PipelineAsync functions. The synchronous ones
     * block canvas presentation, and with it every DOM update, until the shader has compiled.
     */
    async compile(create: () => Promise<void>) {
        this.ready = false
        try {
            await create()
        } catch (err) {
            console.error(`${this.constructor.name}: pipeline creation failed`, err)
            this.enabled = false
            this.initialized = false
            return
        }
        this.ready = true
        this.on_update?.()
    }

    load() {
        if (!this.force) {
            this.enabled = (this.get_storage("enabled") || (this.enabled && "1")) == "1"
        }
    }

    on_enable() {
        this.set_storage("enabled", "1")
    }

    on_disable() {
        this.set_storage("enabled", "0")
    }

    run(encoder: GPUCommandEncoder, video_time: number, tex_in: GPUTextureView, tex_in_res: [number, number]) {
        console.log(`${this.constructor.name}.run not implemented`)
    }

    create_shader(code: string) {
        const module = this.device.createShaderModule({ code })
        const log = async () => {
            const info = await module.getCompilationInfo();

            for (const message of info.messages) {
                console.error(`Line ${message.lineNum}:${message.linePos} - ${message.message}`)
            }
        }
        log()

        return module
    }
}
