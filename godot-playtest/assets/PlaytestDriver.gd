extends Node
## gstack /godot-playtest driver autoload.
##
## Reads the compiled JSON action list produced by
## `godot-playtest/src/compile-script.ts` and replays it against
## Input.action_press()/action_release(), taking a screenshot at each
## declared checkpoint. Added as an autoload only — no existing gameplay
## script is touched (spec Acceptance Criterion 5).
##
## Action list path resolution (first match wins):
##   1. GSTACK_PLAYTEST_ACTIONS environment variable
##   2. `--playtest-actions <path>` after `--` on the command line
## If neither is set, this autoload is a no-op so the game runs normally
## outside a playtest invocation.
##
## Screenshot directory: GSTACK_PLAYTEST_SCREENSHOT_DIR env var, defaults
## to "user://gstack-playtest-screenshots/".
##
## Result file: GSTACK_PLAYTEST_RESULT env var, if set, is (re)written after
## every checkpoint with the checkpoints reached so far — so a crash or hang
## mid-script still leaves the host process a record of how far the run got.

var _actions: Array = []
var _checkpoints: Array = []
var _screenshot_dir := "user://gstack-playtest-screenshots/"
var _result_path := ""
var _running := false


func _ready() -> void:
	var actions_path := _resolve_actions_path()
	if actions_path == "":
		return  # not a playtest invocation — run the game normally

	var env_screenshot_dir := OS.get_environment("GSTACK_PLAYTEST_SCREENSHOT_DIR")
	if env_screenshot_dir != "":
		_screenshot_dir = env_screenshot_dir
	_result_path = OS.get_environment("GSTACK_PLAYTEST_RESULT")

	DirAccess.make_dir_recursive_absolute(_screenshot_dir)

	var file := FileAccess.open(actions_path, FileAccess.READ)
	if file == null:
		push_error("PlaytestDriver: could not open action list at %s" % actions_path)
		get_tree().quit(1)
		return

	var parsed = JSON.parse_string(file.get_as_text())
	file.close()
	if typeof(parsed) != TYPE_DICTIONARY or not parsed.has("actions"):
		push_error("PlaytestDriver: malformed action list at %s" % actions_path)
		get_tree().quit(1)
		return

	_actions = parsed["actions"]
	_running = true
	_run_actions()


func _resolve_actions_path() -> String:
	var env_path := OS.get_environment("GSTACK_PLAYTEST_ACTIONS")
	if env_path != "":
		return env_path

	var user_args := OS.get_cmdline_user_args()
	for i in range(user_args.size()):
		if user_args[i] == "--playtest-actions" and i + 1 < user_args.size():
			return user_args[i + 1]
	return ""


func _run_actions() -> void:
	for action in _actions:
		if not _running:
			return
		match action.get("type", ""):
			"press":
				await _do_press(action.get("action", ""))
			"hold":
				await _do_hold(action.get("action", ""), action.get("duration_ms", 0))
			"wait":
				await _wait_ms(action.get("duration_ms", 0))
			"checkpoint":
				await _do_checkpoint(action.get("label", "unlabeled"))
			_:
				push_warning("PlaytestDriver: unknown action type %s" % action.get("type", ""))

	# Script finished with no crash/hang — quit cleanly (exit code 0) so the
	# host process classifies this run as 'clean'.
	get_tree().quit(0)


func _do_press(action_name: String) -> void:
	if action_name == "" or not InputMap.has_action(action_name):
		push_warning("PlaytestDriver: unknown input action %s" % action_name)
		return
	Input.action_press(action_name)
	await get_tree().process_frame
	Input.action_release(action_name)


func _do_hold(action_name: String, duration_ms: int) -> void:
	if action_name == "" or not InputMap.has_action(action_name):
		push_warning("PlaytestDriver: unknown input action %s" % action_name)
		await _wait_ms(duration_ms)
		return
	Input.action_press(action_name)
	await _wait_ms(duration_ms)
	Input.action_release(action_name)


func _wait_ms(duration_ms: int) -> void:
	if duration_ms <= 0:
		return
	await get_tree().create_timer(duration_ms / 1000.0).timeout


func _do_checkpoint(label: String) -> void:
	var elapsed_ms := int(Time.get_ticks_msec())
	var safe_label := label.to_lower().replace(" ", "-")
	var screenshot_path := _screenshot_dir.path_join("%d-%s.png" % [_checkpoints.size(), safe_label])

	# get_viewport().get_texture() requires an actually-rendered frame, which
	# is why the launcher uses an off-screen window instead of --headless
	# (see godot-playtest/src/launch.ts) — headless mode produces a blank image.
	await RenderingServer.frame_post_draw
	var image := get_viewport().get_texture().get_image()
	image.save_png(screenshot_path)

	_checkpoints.append({
		"label": label,
		"screenshot": screenshot_path,
		"timestamp_ms": elapsed_ms,
	})
	_write_result()


func _write_result() -> void:
	if _result_path == "":
		return
	var file := FileAccess.open(_result_path, FileAccess.WRITE)
	if file == null:
		return
	file.store_string(JSON.stringify({"checkpoints": _checkpoints}))
	file.close()
