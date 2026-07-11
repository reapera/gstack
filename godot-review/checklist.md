# Godot Review Checklist

## Instructions

Review the `git diff origin/<base> -- '*.gd'` output for the issues listed
below. Be specific — cite `file:line` and suggest fixes. Skip anything that's
fine. Only flag real problems.

**Two-pass review:**
- **Pass 1 (CRITICAL):** Signal Connection Leaks, Process vs Physics Process, Node Lifecycle / Leaked Instances. Highest severity — these cause runtime bugs, not just style issues.
- **Pass 2 (INFORMATIONAL):** Fragile Node Paths, Autoload/Singleton Overuse, Missing Static Type Hints, Circular `class_name` References. Lower severity but still actioned.

All findings get action via Fix-First Review: obvious mechanical fixes are applied automatically,
genuinely ambiguous issues are batched into a single user question.

**Output format:**

```
Godot Review: N issues (X critical, Y informational)

**AUTO-FIXED:**
- [file:line] Problem → fix applied

**NEEDS INPUT:**
- [file:line] Problem description
  Recommended fix: suggested fix
```

If no issues found: `Godot Review: No issues found.`

Be terse. For each issue: one line describing the problem, one line with the fix. No preamble, no summaries, no "looks good overall."

---

## Review Categories

### Pass 1 — CRITICAL

#### Signal Connection Leaks
- `connect()` calls (Godot 4 `signal.connect(callable)` syntax, or the Godot 3
  `.connect("signal_name", target, "method")` style) made without a matching
  `disconnect()` in `_exit_tree()` — on scene reload or re-instantiation, this
  either leaks the callable (the freed instance keeps receiving signals from a
  still-alive emitter, e.g. an autoload or a persistent parent) or causes a
  duplicate-connection error the next time the scene loads (Godot 4 raises
  "Signal is already connected" unless `CONNECT_REFERENCE_COUNTED` was used
  deliberately).
- Signals connected in `_ready()` to a persistent global/autoload emitter, with
  no corresponding `disconnect()` anywhere in the script — same failure mode,
  higher blast radius, since the autoload outlives every scene that connects
  to it.

#### Process vs Physics Process
- Movement, velocity, or collision-affecting logic inside `_process(delta)`
  instead of `_physics_process(delta)` — `_process` runs once per rendered
  frame (a variable rate that tracks monitor refresh rate / vsync / frame
  drops), so physics-affected motion computed there produces frame-rate-
  dependent speed and desyncs from the physics engine's fixed tick.
- Direct manipulation of `CharacterBody2D`/`CharacterBody3D`/`RigidBody2D`/
  `RigidBody3D` state (`velocity`, `move_and_slide()`, `apply_impulse()`,
  `apply_central_force()`, etc.) outside `_physics_process`.

#### Node Lifecycle / Leaked Instances
- `.instantiate()` (Godot 4) or `.instance()` (Godot 3) on a `PackedScene` with
  no corresponding `queue_free()` anywhere the instance's lifecycle ends —
  dynamically spawned nodes (bullets, enemies, particles, popups, pooled
  effects) that are never freed accumulate for the life of the running scene.
- Nodes removed from the tree via `remove_child()` without a following
  `queue_free()` — removing from the tree does not free the node's memory.

### Pass 2 — INFORMATIONAL

#### Fragile Node Paths
- `@onready var x = get_node("Foo/Bar/Baz")` or `$Foo/Bar/Baz` using a
  hardcoded string path — breaks silently on scene rename or node move
  (returns `null`, or worse, only throws at runtime when that code path
  actually executes). Prefer `%UniqueName` (a scene-unique node, marked with
  the `%` prefix in the scene tree dock) or an `@export var x: NodePath` so
  the wiring survives refactors and stays visible in the Inspector.

#### Autoload / Singleton Overuse
- New global state added to an existing autoload/singleton, or a new autoload
  introduced, where the same data could be scoped to the node(s) that
  actually need it — each new autoload dependency is a piece of implicit
  global coupling that's invisible from the scene tree and harder to reason
  about or test in isolation.

#### Missing Static Type Hints
- `@export var` declarations, or function parameters/return types, left
  untyped in Godot 4 where a concrete type is known at the call site — Godot
  4's optional static typing gives editor autocompletion, catches type errors
  at parse time instead of runtime, and has a measurable performance cost
  difference (typed GDScript skips some runtime type resolution).

#### Circular class_name References
- Two scripts with `class_name` declarations that reference each other's type
  directly, in a way that creates a load-order cycle (e.g. `Enemy.gd` typing a
  parameter as `Player`, and `Player.gd` typing a parameter as `Enemy`, both
  via the global `class_name` symbol rather than duck-typing or a shared base
  class) — Godot's parser can fail to resolve these deterministically
  depending on which script loads first.

---

## Severity Classification

```
CRITICAL (highest severity):        INFORMATIONAL:
├─ Signal Connection Leaks          ├─ Fragile Node Paths
├─ Process vs Physics Process       ├─ Autoload / Singleton Overuse
└─ Node Lifecycle / Leaked          ├─ Missing Static Type Hints
   Instances                        └─ Circular class_name References

All findings are actioned via Fix-First Review. Severity determines
presentation order and classification of AUTO-FIX vs ASK — critical
findings lean toward ASK (they're riskier, and fixing them can change
runtime behavior), informational findings lean toward AUTO-FIX (they're
more mechanical).
```

---

## Fix-First Heuristic

```
AUTO-FIX (agent fixes without asking):        ASK (needs human judgment):
├─ Hardcoded node path → %UniqueName or       ├─ Signal disconnect additions
│  exported NodePath (once the unique         │  (behavior-changing — verify
│  name is confirmed to exist)                │  the emitter's lifetime first)
├─ Missing type hints on obviously-typed      ├─ _process → _physics_process
│  exports/params                             │  moves (verify delta usage and
├─ queue_free() added after remove_child()    │  per-frame assumptions elsewhere)
│  with no other lifecycle concern            ├─ Autoload/singleton overuse
└─ Trivial NodePath export scaffolding        │  (architecture decision)
                                               └─ Circular class_name fix
                                                  (architecture decision, may
                                                  require restructuring)
```

**Rule of thumb:** If the fix is mechanical and a senior Godot dev would apply
it without discussion, it's AUTO-FIX. If reasonable engineers could disagree
about the fix (especially anything touching physics timing or signal
lifetime), it's ASK.

---

## Suppressions — DO NOT flag these

- Signals connected with `CONNECT_ONE_SHOT` — these auto-disconnect after
  firing once, so there's no leak to guard against.
- `_process()` used for purely visual/cosmetic per-frame updates (animation
  blending, camera lerp/follow, UI polling, particle tweaks) — only
  physics-affecting logic needs `_physics_process`.
- Hardcoded `get_node()`/`$Path` references within the same scene where the
  node is a guaranteed direct child never expected to move (e.g. a built-in
  engine node like `$AnimationPlayer` in a script tightly coupled to one
  scene file). Flag only when the path traverses multiple levels or crosses
  into a sibling branch that a scene refactor is likely to touch.
- Autoloads that are genuinely global by nature (e.g. a `GameState`,
  `AudioManager`, or `SaveSystem` singleton) — flag new usage only when the
  same data is unnecessarily promoted from local to global scope.
- ANYTHING already addressed in the diff you're reviewing — read the full
  filtered diff before commenting.
