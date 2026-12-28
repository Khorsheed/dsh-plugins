# Agent Note: Enable software WebGL in headless Chrome

Status: implemented

## Problem

The first push after 522 local commits failed required CI in all 12 three-dimensional Game browser checks. The Ubuntu runner's Chromium could not create a WebGL context, so the games never became ready and the smoke checks reported blank output. The same checks passed on the macOS development machine. `ChromeChecker` did not select a software renderer or explicitly allow SwiftShader, while current headless Chromium requires that opt-in on display-less runners.

## Decision

Launch headless Chrome with `--use-gl=angle`, `--use-angle=swiftshader`, and `--enable-unsafe-swiftshader`. This selects ANGLE's software SwiftShader implementation and permits its use for these checks. The initial software-rendered navigation has the same 30-second budget as browser launch, replacing the former 10-second limit that could expire during cold starts. The existing browser lifecycle, readiness checks, screenshot capture, and console-error assertions remain in force.

## Alternatives considered

- **Skip 3D checks when WebGL is unavailable**: rejected because it removes exactly the browser coverage CI is meant to provide.
- **Filter WebGL context errors out of the failure list**: rejected because the checks must render the game rather than hide startup failures.
- **Disable the browser sandbox**: rejected as unnecessary for this rendering requirement; the launch change is limited to the software graphics backend.

## Consequences

Display-less CI and machines without a usable GPU can execute the real 3D checks through software rendering. Software rendering costs more CPU than a working GPU path, but the behavior and failure reporting of the checks are preserved. The earlier assumption that headless Chrome needs no graphics flags is retired.

## Testing

The Game package uses its standard build and test commands, including all 12 three-dimensional checks in `tests/three3d.chrome.spec.ts`. The pushed change is also checked by the required GitHub `gates` job and the forward-host `next-compat` job.
