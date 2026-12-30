// Entry point of the E2E TEST BUILD only (see tests/e2e/build_test_pack.py).
// Loads the real add-on first, then the harness, then the test files: the foundation's, then one per engine area
// (their order is the run order). Area agents add tests to their own file only (docs/engine-plan.md §9).
import "./main.js";
import "./e2e_harness.js";
import "./e2e_core.js";
import "./e2e_viewfinder.js";
import "./e2e_capture.js";
import "./e2e_far.js"; // far land: more of the capture area's tests
import "./e2e_viewer.js";
import "./e2e_darkroom.js";
import "./e2e_frames.js";
import "./e2e_book.js";
import "./e2e_flow.js";
import "./e2e_photo.js"; // the new drawing: films through the shutter and the table, and what they cost
import "./e2e_upgrade.js";

// tests/e2e/run-filter.sh waits for this line (every test file is loaded by now)
console.warn("FILMCAM_E2E_LOADED");
