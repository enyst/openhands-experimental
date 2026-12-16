# Project worker header touch regression

The nightly run reproduced #72 twice on separate synthetic workers at 390 × 844. Chromium targeted Git actions at the center of the Resolve button. The project badge did not shrink, so the adjacent buttons extended into the Git control’s space.

| Loaded Canvas source | Build | Result |
| --- | --- | --- |
| `2b3a04f5a8315d0cbe238dbb6acf081722f7d623a049d98a0a6ab63912b159ae` | `483f847874e536fb` | 390px tap intercepted. The same Writer path worked at 1440px. |
| `db45f407de118d020a888de0009baa401408aa86d3a4e959dcaa1359f181b7fc` | `147ad80a1b2c1277` | Resolve and Reopen worked at 1440, 390, and 320px. The resolved banner and project board agreed with the Server, and Git actions opened independently. |

Both builds were paired with source-built Server and SDK `0455423e3603270bff2a0165aa6aef272148d0c7388ca860c701100b9b02597d`. The coordinator and workers used a local scripted model. The cropped screenshots contain only synthetic project and conversation names. [390px before](before-390.png), [390px after](after-390.png), [320px after](after-320.png), [before layout measurements](before-hit-layout.json).

The new Playwright case uses Chromium touch input at 390 and 320px. The identical test failed on main when the right-hand controls intercepted the tap and passed on the fix. Four targeted Vitest files passed all 75 tests. Type checking, ESLint on the changed components, and Prettier on the changed code and test passed. The narrower desktop configuration with an open Project drawer also kept Resolve hit-testable.
