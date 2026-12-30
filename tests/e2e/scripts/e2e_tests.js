// Compatibility only: the spike builds (spikes/stage0/run.sh, spikes/stage1/build.sh) generate an entry that imports
// "./e2e_tests.js". The suite itself now lives in e2e_harness.js + e2e_core.js + one file per engine area, loaded by
// e2e_entry.js (docs/engine-plan.md §9). Never add tests here.
import "./e2e_harness.js";
import "./e2e_core.js";
import "./e2e_viewfinder.js";
import "./e2e_capture.js";
import "./e2e_viewer.js";
import "./e2e_darkroom.js";
import "./e2e_frames.js";
import "./e2e_book.js";
import "./e2e_flow.js";
import "./e2e_upgrade.js";
