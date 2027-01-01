# LocalMaxxer fork notes

This repository is a personal fork of [LocalMaxxer](https://github.com/LocalMaxxer/LocalMaxxer) (v0.4.0). Fork changes stay in new files wherever possible so later upstream releases are easy to merge.

## What this fork adds

1. **In-chat images via ComfyUI.** Chat can ask local ComfyUI (`http://127.0.0.1:8188` by default) to draw pictures, show them in the conversation, and save them. Workflow presets are editable JSON files. The built-in LocalMaxxer image model **Qwen-Image 2.1 Turbo is not used** for this feature (that checkpoint is under the non-commercial Qwen Research License).
2. **Export.** Each message has PDF and Excel buttons. PDF keeps text, markdown tables, and generated images. Excel turns markdown tables into sheets.

## Licenses and model files (RTX 4060 8 GB + 32 GB RAM)

Checked January 2027 against the Hugging Face model cards:

| Preset | Use | License | Files for 8 GB VRAM |
| --- | --- | --- | --- |
| `z-image-turbo` | Illustrations, board-game and card art | Apache 2.0 ([Tongyi-MAI/Z-Image-Turbo](https://huggingface.co/Tongyi-MAI/Z-Image-Turbo), [Comfy-Org/Z-Image-Turbo](https://huggingface.co/Comfy-Org/Z-Image-Turbo)) | `z_image_turbo_int8_convrot.safetensors` (6.20 GB) in `models/diffusion_models/`; `qwen_3_4b_fp8_mixed.safetensors` (5.63 GB) in `models/text_encoders/` (or `qwen_3_4b_fp4_mixed.safetensors`, 3.48 GB, if memory is tight); `ae.safetensors` (335 MB) in `models/vae/` |
| `moss-image` | Pictures that must contain readable text | Apache 2.0 ([OpenMOSS-Team/MOSS-Image-SFT](https://huggingface.co/OpenMOSS-Team/MOSS-Image-SFT), [Comfy-Org/MOSS-Image](https://huggingface.co/Comfy-Org/MOSS-Image)) | `moss_image_sft_int8_convrot.safetensors` (5.41 GB); `qwen3.5_9b_w4a8_gptq.safetensors` (7.34 GB); `flux2-vae_small.safetensors` (250 MB). Needs ComfyUI 0.42.0+ |
| `qwen-image-2512` | Pictures with text (Apache 2.0 Qwen-Image-2512, **not** 2.1 Turbo) | Apache 2.0 ([Qwen/Qwen-Image-2512](https://huggingface.co/Qwen/Qwen-Image-2512), GGUF: [unsloth/Qwen-Image-2512-GGUF](https://huggingface.co/unsloth/Qwen-Image-2512-GGUF)) | `qwen-image-2512-Q4_K_S.gguf` (12.32 GB) in `models/unet/` (Q4_K_M is 13.30 GB; Q3_K_M is 9.01 GB if RAM/VRAM is tight); `qwen_2.5_vl_7b_fp8_scaled.safetensors` (9.38 GB); `qwen_image_vae.safetensors` (254 MB). Needs the [ComfyUI-GGUF](https://github.com/city96/ComfyUI-GGUF) custom node |

On 8 GB, ComfyUI offloads parts of the model to the 32 GB of system RAM. Start ComfyUI with `--lowvram` if a run runs out of memory. Keep the fork setting **Unload the chat model during image generation** on so the chat model and ComfyUI do not fight for the same 8 GB.

## ComfyUI setup on Windows

1. Install [ComfyUI for Windows](https://www.comfy.org/download) and start it. Confirm the page opens at `http://127.0.0.1:8188`.
2. Download the files for the preset you want (table above) into the matching `ComfyUI/models/...` folders.
3. For Qwen-Image-2512 only: install ComfyUI-GGUF (`custom_nodes/ComfyUI-GGUF`) and restart ComfyUI.
4. In LocalMaxxer: **Settings → ComfyUI images**. Leave the address at `http://127.0.0.1:8188` unless you changed the port. Click **Check ComfyUI**.
5. In chat, ask for an illustration (`Draw a forest fox for a board-game card`) or click **Generate image** on a message. Pick the preset in Settings first: Z-Image Turbo for art, MOSS-Image or Qwen-Image-2512 when the picture must contain text.

Custom workflows: **Settings → ComfyUI images → Open custom workflows folder**. Save a ComfyUI **API** JSON (File → Export (API)). Optional placeholders: `{{PROMPT}}`, `{{NEGATIVE}}`, `{{SEED}}`, `{{WIDTH}}`, `{{HEIGHT}}`.

If ComfyUI is not running, the chat shows a clear error in English, or in French when the Windows UI language is French.

Generated files go to the LocalMaxxer Images folder, subfolder `comfy`.

## New files (safe to keep across upstream merges)

- `FORK.md`
- `app/src/main/fork/` — ComfyUI client, workflow loader, PDF/XLSX writers
- `app/src/renderer/fork/` — chat buttons, settings card, image display
- `app/assets/fork/workflows/` — shipped workflow JSON
- `app/ui/fork.css`
- `scripts/test-fork.mjs`
- `.github/workflows/fork-windows.yml` — manual Windows installer build

## Touched upstream files (hook points only)

- `app/src/main/main.ts` — import and `registerFork(...)`
- `app/src/main/preload.ts` — IPC bridge methods `fork*`
- `app/src/renderer/chat.ts` — message images/export buttons, settings section, system note, after-reply generation
- `app/ui/index.html` — stylesheet link for `fork.css`

No engine, rename, or formatting changes.

## Merge a new upstream release

```bash
git remote add upstream https://github.com/LocalMaxxer/LocalMaxxer.git   # once
git fetch upstream
git checkout main
git merge upstream/main
```

Conflicts, if any, are most likely in the four hook files above, especially `app/src/renderer/chat.ts` around message rendering, settings, `requestFor`, and the chat `done` handler. Keep upstream logic, then re-apply the small fork calls (`forkMessageBlock`, `forkMessageActions`, `forkSettingsSection`, `forkSystemNoteNow`, `forkAfterAssistant`, `registerFork`).

After merging:

```bash
cd app && npm ci && npm run typecheck && cd ..
node scripts/test-fork.mjs
```

## Windows installer for this fork

GitHub: **Actions → Fork Windows installer → Run workflow**. Download `LocalMaxxer-Win64-Setup` from the run artifacts.

Local Windows build (same script as upstream):

```powershell
# Needs Node, Rust, and glslang (Vulkan SDK or LMX_GLSLANG)
powershell -File scripts/package-windows.ps1
```

The installer is written to `release/LocalMaxxer-Win64-Setup.exe` when Inno Setup 6 is installed; otherwise the zip is still produced.
