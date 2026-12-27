# Local verification

The working tree passed 32 unit and 41 browser checks, including local studio changes outside this extraction. An isolated checkout of the staged extraction passed both builds, all 28 tracked application unit tests and the 8 package tests. The package passed 8 tests including browser GLB export and reimport, deterministic replay, parent rotation, fair scheduling, obstacle and pedestrian detours, clips, cloth and physics cleanup. The npm pack check installed the 32-file archive without Cannon. A separate strict TypeScript smoke check resolved the main declarations and a separate install loaded the optional Cannon adapter.

## Offline examples

Build with npm run build, then open the files below directly or run npm run browser. Generated HTML, PNG captures and the tarball are ignored build output. The script opens each HTML in an offline browser context, checks for HTTP requests, JavaScript and shader errors, captures a screenshot and disposes the actor and renderer. Three r188, Chrome 159.0.8154.113, macOS Apple M5, 800 × 520, antialiasing on. WebGL used ANGLE Metal. Backend identification is read from the renderer. WebGPU uses portable materials.

| File | Backend | Create ms | FPS | Update ms | Draws | Triangles | Geometries | Textures | JS heap MiB |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| [portrait](dist/portrait.html) | WebGL2 | 3256 | 60.0 | 0.075 | 9 | 327657 | 8 | 8 | 36.9 |
| [gait](dist/gait.html) | WebGL2 | 1538 | 60.0 | 0.155 | 9 | 138264 | 8 | 8 | 123.4 |
| [passenger](dist/passenger.html) | WebGL2 | 1373 | 60.0 | 0.222 | 12 | 138300 | 11 | 8 | 116.1 |
| [driver](dist/driver.html) | WebGL2 | 1375 | 60.0 | 0.198 | 25 | 138738 | 26 | 7 | 128.3 |
| [platform](dist/platform.html) | WebGL2 | 1546 | 60.1 | 0.810 | 53 | 95412 | 49 | 19 | 14.8 |
| [crowd](dist/crowd.html) | WebGL2 | 2341 | 60.0 | 0.845 | 51 | 200382 | 25 | 51 | 21.1 |
| [dense](dist/dense.html) | WebGL2 | 1542 | 60.0 | 1.333 | 201 | 1053478 | 13 | 201 | 41.4 |
| [tracking](dist/tracking.html) | WebGL2 | 1312 | 60.0 | 0.210 | 10 | 139224 | 9 | 8 | 118.9 |
| [webgpu](dist/webgpu.html) | WebGPU | 1309 | 59.9 | 0.243 | 10 | 138265 | 9 | 5 | 130.9 |
| [offline](dist/offline.html) | WebGL2 | 1313 | 60.0 | 0.215 | 9 | 138264 | 8 | 8 | 120.5 |

Measurements cover 60 animation frames after 12 warmup frames. Update cost is mean CPU time around actor.update, including movement and avoidance. FPS includes presentation pacing. Small differences around 60 are sampling noise. Draws and geometry counts include scenery, and texture counts can include bone textures. Creation excludes renderer startup and first-frame shader compilation. JS heap is a point sample of browser memory, subject to garbage collection and process sharing. It does not measure VRAM or retained memory per person.

The platform has 18 actors. The 50-person adaptive example uses a 30-rig update cap. The 200-person lightweight example caps at 50. One shared geometry per appearance still costs one draw per pedestrian. No mobile, long-duration, high-resolution or full simulator benchmark was performed. See [raw readings](benchmark.json) and [implementation boundaries](README.md).
