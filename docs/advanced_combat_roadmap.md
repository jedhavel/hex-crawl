# Energy System & Advanced GURPS 4e Combat Roadmap

This document describes the hidden energy scheduler and world-time combat state model implemented across `game.js`, `combat.js`, `character.js`, and `index.html`, along with the advanced GURPS 4th Edition combat mechanics intentionally deferred for future iterations.

---

## 1. Implemented Architecture

### Hidden Energy Scheduler (`ENERGY_PER_SECOND = 100`)
- **World Time (`state.worldTime`)**: Continuous timeline measured in hidden energy units, where `100` units = `1.0` second (`elapsedSeconds = Number((worldTime / 100).toFixed(1))`).
- **Energy Gain Rate (`actor.energyRate`)**: Defaults to `1.0` for both the player and dungeon inhabitants (all actors gain `100` energy per second unless modified by future effects like *Haste*, *Slow*, or *Altered Time Rate*).
- **Tie-Breaking & Initiative**: Actors act when `actor.energy >= 0` (post-pay debt model). Ready actors are sorted by `basicSpeed = (DX + HT) / 4`, with the player winning exact ties.
- **Step & Action Costs**:
  - **Step**: `(100 * tile.moveCost) / effectiveMove` (e.g., `20` energy on flat stone at Move 5; `40` energy on Rubble).
  - **1-Step Attack Discount**: Taking a hex step grants `pendingStepDiscount` (up to `80` energy) valid for `1.0s`; an immediate melee Attack pays `Math.max(20, 100 - pendingStepDiscount)` so `Step + Attack` totals `1.0s` (`100` energy), modeling GURPS's free 1-yard Step before attacking.
  - **Melee Attack**: `100` energy (minus any active 1-step discount).
  - **Ready Maneuvers (`100` energy)**: Opening/closing unlocked doors, picking locks, picking up ground loot, donning/removing armor, readying/stowing light sources, eating rations, and quaffing potions.
  - **Fast-Draw / Quick-Draw (`fast_draw`, DX/E)**: Swapping, sheathing, or strapping weapons and shields rolls against `fast_draw`; on success, the swap is instantaneous (`0` energy) instead of a `100`-energy Ready maneuver.
  - **All-Out Defense (`s` when enemy visible)**: `100` energy. Triggers a RAW HT Consciousness Roll at `≤ 0 HP` and activates **Double Defense** (`allOutDefenseType = 'DOUBLE'`, `allOutDefenseUntil = worldTime + 100`). If the defender's best Active Defense fails, they immediately attempt a second, different Active Defense.
  - **Do Nothing / Wait (`Space`, or `s` when no enemy is visible)**: `100` energy. Safe at `≤ 0 HP` without triggering an HT consciousness roll.

### World-Time Sliding Windows (`pruneActorWorldTimeStates`)
Instead of resetting defense counters and penalties at the start of an actor's next action (which would let `0.2s` micro-steps clear penalties 5× per second), 1-second states are anchored to `state.worldTime`:
- **Active Defenses (`dodgeTimestamps`, `parryTimestamps`, `blockTimestamps`)**: Cumulative `-1` Dodge penalties, `-4` (`-2` two-handed unarmed) multi-Parry penalties, and the 1/round Shield Block limit count usages within the last `100` energy (`worldTime - ts < 100`).
- **Unbalanced Weapon Parry Lockout (`unbalancedAttackUntil`)**: Attacking with an Unbalanced (`U`) weapon blocks Parrying with it until `worldTime + 100`.
- **Shock Penalty (`shockExpiresAt`)**: Injury shock (`-1` to `-4`) applies until `worldTime + 100`.
- **Sub-Zero Consciousness & Stun Recovery**: At `≤ 0 HP`, active maneuver HT Consciousness checks are gated by `nextConsciousnessCheckTime = worldTime + 100` (at most once per `1.0s`).

---

## 2. Deferred Advanced GURPS 4e Combat Concerns

The following rules create edge cases under a fractional energy scheduler and are deferred for future implementation:

### 1. Move-and-Attack Penalties
- **Issue**: With fractional steps, an actor can move 3+ hexes (`0.6s`) and then immediately attack (`1.0s`) without paying GURPS Move-and-Attack penalties (skill capped at 9, `-4` to hit, no Parry).
- **Status**: Intentionally omitted for now (only the 1-step discount is tracked).
- **Future Design**: Track cumulative movement energy or hexes moved in the trailing `100` world-time window (`moveHistory` timestamps) and trigger Move-and-Attack restrictions if `> 1` hex was traversed before an attack.

### 2. Retreat (`+3` Dodge / `+1` Parry or Block, B377)
- **Issue**: A GURPS Retreat is a free 1-yard defensive step away from an attacker during *their* turn, limited to once per second. If Retreat costs `0` energy, it needs a world-time cooldown (`retreatCooldownUntil = worldTime + 100`); if it costs step energy, retreating slows down the defender's next offensive action (deviating from RAW).
- **Future Design**: Implement Retreat as a `0`-energy reactive step gated by `worldTime >= retreatCooldownUntil`, checking for a safe adjacent hex away from the attacker.

### 3. Wait Maneuver & Mid-Movement Interrupts (Reach 2 Weapons, Stop-Thrusts)
- **Issue**: Standard energy priority queues run an actor's full movement step before consulting other actors. Under RAW, a delver holding a Reach 2 spear in a Wait stance should interrupt a charging goblin *at the moment* it steps into Reach 2 (`t + 0.2s`), before it reaches Reach 1.
- **Future Design**: Add an interrupt hook inside hex-step resolution that checks nearby actors with active `WAIT_TRIGGER` conditions before resolving subsequent steps or attacks.

### 4. Multi-Second Maneuvers & Momentum (Aim, Evaluate, Sprint, Slam, Reload, Change Posture)
- **Issue**: **Aim** (`+Acc`, `+1`, `+2`), **Evaluate** (`+1`/s up to `+3`), **Sprinting** (`+20%` Move after 1s straight movement), and **Slam** collision velocity rely on tracking consecutive seconds spent maintaining a posture or action.
- **Future Design**: Store `maneuverStreakStartTime` and `maneuverStreakType` on actors so bonus tiers derive from `(worldTime - maneuverStreakStartTime) / 100`.

### 5. Facing & Flank/Rear Attacks (B390)
- **Issue**: GURPS allows 1 free hex-side facing change per hex moved, whereas turning in place mid-combat is constrained. Under an energy model, free turning allows effortless 360° spinning; charging step energy for every 60° turn can make corridor navigation feel tedious.
- **Future Design**: Allow free facing changes onto the direction of travel during movement, and gate defensive facing pivots or flank/rear defense penalties (`-2` side, no defense from rear) behind explicit hex-arc math (`HEX_DIRECTIONS` angle deltas).

### 6. Committed & All-Out Attack Variants
- **Issue**: **All-Out Attack** (Determined `+4` to hit, Strong `+2`/`+1 per die` damage, Double 2 attacks) forfeits *all* Active Defenses until the attacker's next turn (`worldTime + 100`).
- **Future Design**: Mirror `allOutDefenseUntil` with an `allOutAttackUntil = worldTime + 100` flag checked inside `chooseBestActiveDefense()`.

### 7. Variable `energyRate` Effects (Haste, Slow, Altered Time Rate)
- **Issue**: Modifying `actor.energyRate` (e.g., `1.5` for Haste, `2.0` for Altered Time Rate) raises a subtle question: should `1.0s` combat timers (`allOutDefenseUntil`, `shockExpiresAt`, defense timestamps) stay anchored to **world time (`100`)** or **personal subjective time (`100 / energyRate`)**?
- **Future Design**: Keep world-time penalties (e.g., enemy Shock) vs. personal turn-cycle buffs (e.g., All-Out Defense lasting until *your* next action) clearly separated when introducing speed-altering magic or advantages.

### 8. Fast-Draw Specializations & Multi-Second Shield Strapping
- **Issue**: Currently a single `fast_draw` skill covers both weapons and shields, and heavy shields (`large_shield`, DB +3) can be strapped/unstrapped in `1.0s` (or `0s` on Fast-Draw). GURPS RAW distinguishes `Fast-Draw (Sword/Two-Handed/etc.)`, has no `Fast-Draw (Shield)`, and requires multiple Ready maneuvers to strap a heavy shield onto an arm (B287).
- **Future Design**: Optionally restrict Fast-Draw to weapons (or Bucklers) and assign multi-second strap times (`200`–`400` energy) to Medium/Large shields.
