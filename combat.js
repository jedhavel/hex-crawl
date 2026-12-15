// combat.js
/**
 * GURPS 4th Edition Combat, Active Defenses, Wounding, Sub-Zero HP & Death Engine
 * -------------------------------------------------------------------------------
 * Implements GURPS Basic Set (pp. 374-382, 419-423) rules + Advantage hooks:
 *  - 3d6 Attack Rolls & Critical Hits (3-4; 5 at Skill 15+; 6 at Skill 16+)
 *  - 3d6 Active Defenses (automatically selects highest available defense by default):
 *      * Dodge: Base Dodge + Shield DB - cumulative dodge penalty (-1 per dodge beyond 1st this round)
 *      * Parry: 3 + floor(Skill / 2) + parryMod + Shield DB + CR (-4 per extra parry; Unbalanced weapons
 *        cannot parry on a round used to attack, nor parry more than once; unarmed Brawling -3 vs weapons)
 *      * Block: 3 + floor(Shield Skill / 2) + blockMod + Shield DB + CR (maximum 1 Block per round, B375)
 *  - DR Subtraction & Wounding Multipliers (cr x1, cut x1.5, imp x2, etc.)
 *  - Shock Penalties (-1 to -4 next turn; ignored with High Pain Threshold!)
 *  - Major Wounds (> maxHp / 2): HT roll (+3 with High Pain Threshold; +1 with Fit)
 *  - Reeling (< 1/3 maxHp): Move and Dodge halved (round up)
 *  - Collapse (<= 0 HP): Move and Dodge halved; HT roll (+1 with Fit) per active turn or Unconscious
 *  - Death Checks (-1x..-4xHP): HT roll (+1 with Fit, +2 with Hard to Kill 2)
 *  - Automatic Death (-5xHP) & Total Destruction (-10xHP)
 */

import { hasAdvantage } from './character.js';
import { ITEM_TEMPLATES } from './item_templates.js';

export const ENERGY_PER_SECOND = 100;

export const WOUNDING_MULTIPLIERS = {
    'pi-': 0.5,
    'cr': 1.0,
    'pi': 1.0,
    'burn': 1.0,
    'tox': 1.0,
    'cut': 1.5,
    'pi+': 1.5,
    'imp': 2.0,
    'pi++': 2.0
};

export function roll3d6() {
    return (
        (1 + Math.floor(Math.random() * 6)) +
        (1 + Math.floor(Math.random() * 6)) +
        (1 + Math.floor(Math.random() * 6))
    );
}

export function rollBasicDamage(dice, mod, dmgType = 'cr') {
    let total = mod;
    for (let i = 0; i < dice; i++) {
        total += 1 + Math.floor(Math.random() * 6);
    }
    const minDmg = dmgType === 'cr' ? 0 : 1;
    return Math.max(minDmg, total);
}

export function evaluateGurpsRoll(effectiveTarget) {
    const roll = roll3d6();
    const margin = effectiveTarget - roll;

    let isCritSuccess = false;
    if (roll <= 4) isCritSuccess = true;
    else if (roll === 5 && effectiveTarget >= 15) isCritSuccess = true;
    else if (roll === 6 && effectiveTarget >= 16) isCritSuccess = true;

    let isCritFailure = false;
    if (roll === 18) isCritFailure = true;
    else if (roll === 17 && effectiveTarget <= 15) isCritFailure = true;
    else if (roll - effectiveTarget >= 10) isCritFailure = true;

    const success = isCritSuccess || (!isCritFailure && roll <= effectiveTarget);

    return {
        roll,
        target: effectiveTarget,
        margin,
        success,
        isCritSuccess,
        isCritFailure
    };
}

export function computeInjury(penetratingDmg, dmgType = 'cr') {
    if (penetratingDmg <= 0) return 0;
    const mult = WOUNDING_MULTIPLIERS[dmgType] ?? 1.0;
    return Math.max(1, Math.floor(penetratingDmg * mult));
}

export function getVitalCondition(actor) {
    const hp = actor.hp;
    const maxHp = actor.maxHp;

    if (actor.isDead) {
        return {
            id: 'DEAD',
            label: 'Dead',
            badgeClass: 'text-rose-500 font-bold',
            halveMoveAndDodge: true,
            collapsePenalty: 0
        };
    }

    if (actor.unconsciousTurns > 0 || actor.isUnconscious) {
        return {
            id: 'UNCONSCIOUS',
            label: 'Unconscious',
            badgeClass: 'text-purple-400 font-bold',
            halveMoveAndDodge: true,
            collapsePenalty: 0
        };
    }

    if (hp <= -5 * maxHp) {
        return {
            id: 'DEAD',
            label: 'Dead (-5×HP)',
            badgeClass: 'text-rose-500 font-bold',
            halveMoveAndDodge: true,
            collapsePenalty: -5
        };
    }

    if (hp <= 0) {
        const multBelowZero = Math.floor(Math.abs(hp) / maxHp);
        const tierLabel = multBelowZero >= 1 ? `Dying (-${multBelowZero}×HP)` : 'Collapsed (≤0 HP)';
        return {
            id: 'COLLAPSED',
            label: tierLabel,
            badgeClass: 'text-rose-400 font-bold',
            halveMoveAndDodge: true,
            collapsePenalty: -multBelowZero
        };
    }

    if (hp < maxHp / 3) {
        return {
            id: 'REELING',
            label: 'Reeling (<⅓ HP)',
            badgeClass: 'text-amber-400 font-semibold',
            halveMoveAndDodge: true,
            collapsePenalty: 0
        };
    }

    if (hp < maxHp) {
        return {
            id: 'WOUNDED',
            label: 'Wounded',
            badgeClass: 'text-slate-200',
            halveMoveAndDodge: false,
            collapsePenalty: 0
        };
    }

    return {
        id: 'HEALTHY',
        label: 'Healthy',
        badgeClass: 'text-emerald-400',
        halveMoveAndDodge: false,
        collapsePenalty: 0
    };
}

export function ensureCombatFields(actor) {
    if (typeof actor.shockPenalty !== 'number') actor.shockPenalty = 0;
    if (typeof actor.isStunned !== 'boolean') actor.isStunned = false;
    if (typeof actor.isDead !== 'boolean') actor.isDead = false;
    if (typeof actor.isUnconscious !== 'boolean') actor.isUnconscious = false;
    if (typeof actor.unconsciousTurns !== 'number') actor.unconsciousTurns = 0;
    if (typeof actor.deathCause !== 'string') actor.deathCause = '';
    if (typeof actor.highestDeathThresholdChecked !== 'number') {
        actor.highestDeathThresholdChecked = 0;
    }
    // Per-round Active Defense & Unbalanced Weapon tracking (world-time sliding windows)
    if (typeof actor.dodgesThisTurn !== 'number') actor.dodgesThisTurn = 0;
    if (typeof actor.parriesThisTurn !== 'number') actor.parriesThisTurn = 0;
    if (typeof actor.blocksThisTurn !== 'number') actor.blocksThisTurn = 0;
    if (typeof actor.attackedWithUnbalanced !== 'boolean') actor.attackedWithUnbalanced = false;
    if (!Array.isArray(actor.dodgeTimestamps)) actor.dodgeTimestamps = [];
    if (!Array.isArray(actor.parryTimestamps)) actor.parryTimestamps = [];
    if (!Array.isArray(actor.blockTimestamps)) actor.blockTimestamps = [];
    if (typeof actor.unbalancedAttackUntil !== 'number') actor.unbalancedAttackUntil = 0;
    if (typeof actor.shockExpiresAt !== 'number') actor.shockExpiresAt = 0;
    if (typeof actor.allOutDefenseUntil !== 'number') actor.allOutDefenseUntil = 0;
    if (typeof actor.allOutDefenseType !== 'string') actor.allOutDefenseType = 'NONE';
    if (typeof actor.nextConsciousnessCheckTime !== 'number') actor.nextConsciousnessCheckTime = 0;
    if (typeof actor.lastStunRecoveryRollTime !== 'number') actor.lastStunRecoveryRollTime = -Infinity;
    if (typeof actor.energy !== 'number') actor.energy = 0;
    if (typeof actor.energyRate !== 'number') actor.energyRate = 1.0;
    if (typeof actor.pendingStepDiscount !== 'number') actor.pendingStepDiscount = 0;
    if (typeof actor.pendingStepTime !== 'number') actor.pendingStepTime = -Infinity;
}

/** Synchronizes sliding 1.0s (ENERGY_PER_SECOND) defense, shock, and stance states to worldTime */
export function pruneActorWorldTimeStates(actor, worldTime = 0) {
    ensureCombatFields(actor);
    const keepRecent = ts => (worldTime - ts) < ENERGY_PER_SECOND;
    actor.dodgeTimestamps = actor.dodgeTimestamps.filter(keepRecent);
    actor.parryTimestamps = actor.parryTimestamps.filter(keepRecent);
    actor.blockTimestamps = actor.blockTimestamps.filter(keepRecent);
    actor.dodgesThisTurn = actor.dodgeTimestamps.length;
    actor.parriesThisTurn = actor.parryTimestamps.length;
    actor.blocksThisTurn = actor.blockTimestamps.length;
    actor.attackedWithUnbalanced = worldTime < actor.unbalancedAttackUntil;
    if (worldTime >= actor.shockExpiresAt) {
        actor.shockPenalty = 0;
    }
    if (worldTime >= actor.allOutDefenseUntil) {
        actor.allOutDefenseType = 'NONE';
    }
}

export function isAllOutDefenseActive(actor, worldTime = 0) {
    ensureCombatFields(actor);
    return actor.allOutDefenseType !== 'NONE' && worldTime < actor.allOutDefenseUntil;
}

/** Resets all per-round / world-time combat timers (for level init or new delver) */
export function resetActorRoundDefenses(actor) {
    ensureCombatFields(actor);
    actor.dodgeTimestamps = [];
    actor.parryTimestamps = [];
    actor.blockTimestamps = [];
    actor.dodgesThisTurn = 0;
    actor.parriesThisTurn = 0;
    actor.blocksThisTurn = 0;
    actor.unbalancedAttackUntil = 0;
    actor.attackedWithUnbalanced = false;
    actor.shockPenalty = 0;
    actor.shockExpiresAt = 0;
    actor.allOutDefenseUntil = 0;
    actor.allOutDefenseType = 'NONE';
    actor.nextConsciousnessCheckTime = 0;
    actor.lastStunRecoveryRollTime = -Infinity;
    actor.pendingStepDiscount = 0;
    actor.pendingStepTime = -Infinity;
}

/** Helper resolving weapon & shield items for either the Player or an Inhabitant */
function resolveDefenderEquipment(defender, isPlayer) {
    if (isPlayer) {
        const weapon = defender.equippedWeapon || null;
        const offhand = defender.equippedOffhand || null;
        const shield = offhand && offhand.category === 'SHIELD' ? offhand : null;
        return { weapon, shield, offhand };
    }
    const weapon = defender.equippedWeapon
        || (defender.equippedWeaponId ? ITEM_TEMPLATES[defender.equippedWeaponId] : null);
    const shield = defender.equippedShield
        || (defender.equippedShieldId ? ITEM_TEMPLATES[defender.equippedShieldId] : null);
    return { weapon, shield, offhand: shield };
}

/**
 * Evaluates all available GURPS 4e Active Defenses (Dodge, Parry, Block) for `defender`
 * against an incoming melee attack and returns the highest available option.
 */
export function chooseBestActiveDefense({
    defender,
    attackerHasWeapon = false,
    isPlayer = true,
    worldTime = 0,
    excludedTypes = []
}) {
    pruneActorWorldTimeStates(defender, worldTime);
    const { weapon, shield, offhand } = resolveDefenderEquipment(defender, isPlayer);
    const db = shield ? (shield.db || 0) : (defender.db || 0);
    const crBonus = isPlayer && hasAdvantage(defender, 'combat_reflexes') ? 1 : 0;
    const stunMod = defender.isStunned ? -4 : 0;

    const options = [];

    // 1. DODGE: Base Dodge (already includes DB & halving on player, or computed here for inhabitants)
    // Cumulative Dodge penalty: -1 per dodge beyond the first within the last 1.0s (-dodgesThisTurn)
    if (!excludedTypes.includes('DODGE')) {
        let baseDodge;
        if (isPlayer) {
            baseDodge = defender.dodge; // recalculatePlayerStats() includes CR, DB, enc, and Reeling/Collapse halving
        } else {
            const cond = getVitalCondition(defender);
            const rawDodge = defender.dodge || 8;
            const halved = cond.halveMoveAndDodge ? Math.ceil(rawDodge / 2) : rawDodge;
            baseDodge = halved + db;
        }
        const dodgeRepeatPenalty = -(defender.dodgesThisTurn || 0);
        const effDodge = Math.max(3, baseDodge + dodgeRepeatPenalty + stunMod);
        const dodgeNotes = [];
        if (db > 0) dodgeNotes.push(`+${db} DB`);
        if (dodgeRepeatPenalty < 0) dodgeNotes.push(`${dodgeRepeatPenalty} repeat Dodge`);
        if (stunMod < 0) dodgeNotes.push('-4 Stunned');

        options.push({
            type: 'DODGE',
            label: 'Dodge',
            itemName: null,
            target: effDodge,
            priority: 1,
            notes: dodgeNotes
        });
    }

    // 2. PARRY (GURPS 4e B376):
    if (!excludedTypes.includes('PARRY')) {
        const canAttemptUnarmedParry = isPlayer || Boolean(defender.canUnarmedParry);
        if (weapon && weapon.canParry !== false) {
            const blockedByUnbalancedAttack = Boolean(weapon.unbalanced && defender.attackedWithUnbalanced);
            const blockedByUnbalancedRepeat = Boolean(weapon.unbalanced && defender.parriesThisTurn >= 1);

            if (!blockedByUnbalancedAttack && !blockedByUnbalancedRepeat) {
                const wSkill = isPlayer ? defender.weaponSkill : (defender.skill || 10);
                const baseParry = 3 + Math.floor(wSkill / 2) + (weapon.parryMod || 0) + db + crBonus;
                const repeatParryPenalty = -4 * (defender.parriesThisTurn || 0);
                const effParry = Math.max(3, baseParry + repeatParryPenalty + stunMod);

                const parryNotes = [];
                if (db > 0) parryNotes.push(`+${db} DB`);
                if (repeatParryPenalty < 0) parryNotes.push(`${repeatParryPenalty} repeat Parry`);
                if (stunMod < 0) parryNotes.push('-4 Stunned');

                options.push({
                    type: 'PARRY',
                    label: 'Parry',
                    itemName: weapon.name,
                    target: effParry,
                    priority: 2,
                    notes: parryNotes
                });
            }
        } else if (!weapon && canAttemptUnarmedParry) {
            const bSkill = isPlayer ? defender.weaponSkill : (defender.skill || 10);
            const baseParry = 3 + Math.floor(bSkill / 2) + db + crBonus;
            const bothHandsFree = isPlayer ? !offhand : !shield;
            const stepPenalty = bothHandsFree ? -2 : -4;
            const repeatParryPenalty = stepPenalty * (defender.parriesThisTurn || 0);
            const vsWeaponPenalty = attackerHasWeapon ? -3 : 0; // B376: Brawling parry is -3 against weapons (non-thrust)
            const effParry = Math.max(3, baseParry + repeatParryPenalty + vsWeaponPenalty + stunMod);

            const parryNotes = ['Unarmed'];
            if (vsWeaponPenalty < 0) parryNotes.push('-3 vs weapon');
            if (db > 0) parryNotes.push(`+${db} DB`);
            if (repeatParryPenalty < 0) parryNotes.push(`${repeatParryPenalty} repeat Parry`);
            if (stunMod < 0) parryNotes.push('-4 Stunned');

            options.push({
                type: 'PARRY',
                label: 'Parry',
                itemName: 'bare hands',
                target: effParry,
                priority: 2,
                notes: parryNotes
            });
        }
    }

    // 3. BLOCK (GURPS 4e B375):
    if (!excludedTypes.includes('BLOCK') && shield && (defender.blocksThisTurn || 0) === 0) {
        let baseBlock;
        if (isPlayer && typeof defender.block === 'number' && defender.block > 0) {
            baseBlock = defender.block;
        } else {
            const shieldSkill = isPlayer
                ? (defender.shieldSkill || 10)
                : (defender.shieldSkill || defender.skill || 10);
            baseBlock = 3 + Math.floor(shieldSkill / 2) + (shield.blockMod || 0) + db + crBonus;
        }
        const effBlock = Math.max(3, baseBlock + stunMod);
        const blockNotes = [];
        if (db > 0) blockNotes.push(`+${db} DB`);
        if (stunMod < 0) blockNotes.push('-4 Stunned');

        options.push({
            type: 'BLOCK',
            label: 'Block',
            itemName: shield.name,
            target: effBlock,
            priority: 3,
            notes: blockNotes
        });
    }

    if (options.length === 0) return null;
    // Sort by highest effective defense target; break ties by Block > Parry > Dodge
    options.sort((a, b) => (b.target - a.target) || (b.priority - a.priority));
    return options[0];
}

function recordDefenseUsage(defender, chosenDefense, worldTime = 0) {
    if (!chosenDefense) return;
    ensureCombatFields(defender);
    if (chosenDefense.type === 'DODGE') {
        defender.dodgeTimestamps.push(worldTime);
        defender.dodgesThisTurn = defender.dodgeTimestamps.length;
    } else if (chosenDefense.type === 'PARRY') {
        defender.parryTimestamps.push(worldTime);
        defender.parriesThisTurn = defender.parryTimestamps.length;
    } else if (chosenDefense.type === 'BLOCK') {
        defender.blockTimestamps.push(worldTime);
        defender.blocksThisTurn = defender.blockTimestamps.length;
    }
}

export function processSubZeroInjuryChecks(actor, prevHp, injury, attackerName, logFn, isPlayer = true, worldTime = 0) {
    ensureCombatFields(actor);
    const maxHp = actor.maxHp;
    const newHp = actor.hp;

    const hasHpt = isPlayer && hasAdvantage(actor, 'high_pain_threshold');
    const fitBonus = (isPlayer && hasAdvantage(actor, 'fit')) ? 1 : 0;
    const htkBonus = (isPlayer && hasAdvantage(actor, 'hard_to_kill_2')) ? 2 : 0;

    // 1. Shock Penalty for next 1.0s: -1 per HP lost, up to -4 (B419) — ignored with High Pain Threshold (B59)!
    if (injury > 0) {
        if (hasHpt) {
            actor.shockPenalty = 0;
            actor.shockExpiresAt = 0;
        } else {
            if (worldTime >= (actor.shockExpiresAt || 0)) {
                actor.shockPenalty = 0;
            }
            actor.shockPenalty = Math.max(-4, (actor.shockPenalty || 0) - injury);
            actor.shockExpiresAt = worldTime + ENERGY_PER_SECOND;
        }
    }

    // 2. Major Wound check: single injury > maxHp / 2 requires HT roll vs Knockdown & Stun (B420)
    if (injury > maxHp / 2 && newHp > -5 * maxHp) {
        const majorWoundTarget = actor.ht + (hasHpt ? 3 : 0) + fitBonus;
        const bonusLabel = hasHpt ? ' [+3 High Pain Threshold]' : '';
        const htCheck = evaluateGurpsRoll(majorWoundTarget);
        if (!htCheck.success) {
            actor.isStunned = true;
            if (isPlayer) {
                logFn(
                    `MAJOR WOUND (${injury} HP > ½ Max HP)! Failed HT roll (${htCheck.roll} vs ${majorWoundTarget}${bonusLabel}) — Knocked Down & Stunned!`,
                    'warn'
                );
            } else {
                logFn(
                    `${actor.name} suffers a Major Wound (${injury} HP) and is Stunned (HT roll ${htCheck.roll} vs ${majorWoundTarget})!`,
                    'system'
                );
            }
            if (htCheck.isCritFailure || htCheck.margin <= -5) {
                if (isPlayer) {
                    triggerPlayerUnconsciousness(actor, logFn, `knocked unconscious by a devastating Major Wound from ${attackerName}`);
                } else {
                    actor.isDead = true;
                    actor.deathCause = 'knocked out cold by a Major Wound';
                }
            }
        } else if (isPlayer) {
            logFn(
                `Major Wound (${injury} HP)! You stay standing (HT roll ${htCheck.roll} vs ${majorWoundTarget}${bonusLabel}).`,
                'combat'
            );
        }
    }

    if (isPlayer && !actor.isDead) {
        if (prevHp >= maxHp / 3 && newHp < maxHp / 3 && newHp > 0) {
            logFn(`You are REELING (${newHp}/${maxHp} HP < ⅓)! Basic Move and Dodge are halved!`, 'warn');
        }
        if (prevHp > 0 && newHp <= 0 && newHp > -5 * maxHp) {
            logFn(
                `CRITICAL STATE (${newHp}/${maxHp} HP ≤ 0)! Move & Dodge halved; you must roll HT every turn you act to stay conscious!`,
                'warn'
            );
        }
    }

    // 3. Check -5 x HP Automatic Death (B419)
    if (newHp <= -5 * maxHp) {
        actor.isDead = true;
        const bodilyDestroyed = newHp <= -10 * maxHp;
        actor.deathCause = bodilyDestroyed
            ? `Obliterated at ${newHp} HP (-10×HP total destruction) by ${attackerName}`
            : `Slain instantly at ${newHp} HP (-5×HP automatic death threshold) by ${attackerName}`;

        if (isPlayer) {
            logFn(`AUTOMATIC DEATH! HP dropped to ${newHp} (≤ -5×HP = ${-5 * maxHp}). ${actor.deathCause}.`, 'warn');
        }
        return;
    }

    // 4. Check -1xHP, -2xHP, -3xHP, -4xHP HT Death Checks (B419)
    for (let mult = 1; mult <= 4; mult++) {
        const threshold = -mult * maxHp;
        if (prevHp > threshold && newHp <= threshold && actor.highestDeathThresholdChecked < mult) {
            actor.highestDeathThresholdChecked = mult;
            const deathTarget = actor.ht + fitBonus + htkBonus;
            const deathRoll = evaluateGurpsRoll(deathTarget);

            if (!deathRoll.success) {
                const failBy = Math.abs(deathRoll.margin);
                actor.isDead = true;
                if (failBy <= 2 && !deathRoll.isCritFailure) {
                    actor.deathCause = `Mortally wounded at ${newHp} HP (-${mult}×HP check: rolled ${deathRoll.roll} vs HT ${deathTarget}, failed by ${failBy}) fighting ${attackerName}`;
                    if (isPlayer) {
                        logFn(
                            `DEATH CHECK FAILED (-${mult}×HP at ${threshold} HP)! Rolled ${deathRoll.roll} vs ${deathTarget} (failed by ${failBy} → Mortal Wound). Alone in the dark with no surgeon, you succumb to your wounds!`,
                            'warn'
                        );
                    }
                } else {
                    actor.deathCause = `Died failing -${mult}×HP Death Check at ${newHp} HP (rolled ${deathRoll.roll} vs ${deathTarget}) against ${attackerName}`;
                    if (isPlayer) {
                        logFn(
                            `DEATH CHECK FAILED (-${mult}×HP at ${threshold} HP)! Rolled ${deathRoll.roll} vs ${deathTarget} — your heart stops immediately!`,
                            'warn'
                        );
                    }
                }
                return;
            } else if (isPlayer) {
                logFn(
                    `SURVIVED DEATH CHECK (-${mult}×HP at ${threshold} HP)! Rolled ${deathRoll.roll} vs ${deathTarget} — you cling to life at ${newHp} HP!`,
                    'system'
                );
            }
        }
    }
}

export function triggerPlayerUnconsciousness(player, logFn, reason = 'collapsed from blood loss and exhaustion') {
    if (player.isDead) return;
    player.isUnconscious = true;
    player.unconsciousTurns = Math.max(player.unconsciousTurns, 4);
    logFn(
        `UNCONSCIOUS! You ${reason} and slump to the stones helplessly (unable to defend or act)!`,
        'warn'
    );
}

export function checkConsciousnessForActiveManeuver(player, maneuverName, logFn, worldTime = 0) {
    pruneActorWorldTimeStates(player, worldTime);
    if (player.isDead) return false;

    if (player.isUnconscious) {
        logFn(`You are unconscious on the dungeon floor and cannot ${maneuverName}!`, 'warn');
        return false;
    }

    const fitBonus = hasAdvantage(player, 'fit') ? 1 : 0;
    const crBonus = hasAdvantage(player, 'combat_reflexes') ? 6 : 0;

    if (player.isStunned) {
        player.lastStunRecoveryRollTime = worldTime;
        const stunTarget = player.ht + fitBonus + crBonus;
        const stunRecovery = evaluateGurpsRoll(stunTarget);
        if (stunRecovery.success) {
            player.isStunned = false;
            logFn(
                `You shake off Stun (HT roll ${stunRecovery.roll} vs ${stunTarget}), spending this second recovering your wits!`,
                'system'
            );
        } else {
            logFn(
                `Still STUNNED! Failed HT recovery (${stunRecovery.roll} vs ${stunTarget}) — you can only Do Nothing (-4 Active Defenses)!`,
                'warn'
            );
        }
        return false;
    }

    if (player.hp > 0) return true;

    // Gate sub-zero consciousness checks to at most once per 1.0s (ENERGY_PER_SECOND)
    if (worldTime < (player.nextConsciousnessCheckTime || 0)) {
        return true;
    }
    player.nextConsciousnessCheckTime = worldTime + ENERGY_PER_SECOND;

    const multBelowZero = Math.floor(Math.abs(player.hp) / player.maxHp);
    const effectiveHt = player.ht + fitBonus - multBelowZero;
    const modParts = [];
    if (fitBonus > 0) modParts.push('+1 Fit');
    if (multBelowZero > 0) modParts.push(`-${multBelowZero} sub-zero`);
    const modLabel = modParts.length > 0 ? ` (${modParts.join(', ')})` : '';
    const check = evaluateGurpsRoll(effectiveHt);

    if (!check.success) {
        triggerPlayerUnconsciousness(
            player,
            logFn,
            `failed Consciousness Roll while attempting to ${maneuverName} at ${player.hp} HP (rolled ${check.roll} vs ${effectiveHt}${modLabel})`
        );
        return false;
    }

    logFn(
        `Consciousness Check PASSED at ${player.hp} HP (rolled ${check.roll} vs ${effectiveHt}${modLabel}) — you force yourself to ${maneuverName}!`,
        'combat'
    );
    return true;
}

export function tickPlayerCombatEffectsOnTurnEnd(player, hasNearbyThreats, logFn, worldTime = 0) {
    pruneActorWorldTimeStates(player, worldTime);
    if (player.isDead) return;

    const fitBonus = hasAdvantage(player, 'fit') ? 1 : 0;
    const crBonus = hasAdvantage(player, 'combat_reflexes') ? 6 : 0;

    if (player.isStunned && (worldTime - (player.lastStunRecoveryRollTime ?? -Infinity)) > ENERGY_PER_SECOND) {
        player.lastStunRecoveryRollTime = worldTime;
        const rec = evaluateGurpsRoll(player.ht + fitBonus + crBonus);
        if (rec.success) {
            player.isStunned = false;
            logFn(`You recover from Stun at the end of the second (rolled ${rec.roll} vs ${player.ht + fitBonus + crBonus}).`, 'system');
        }
    }

    if (player.isUnconscious) {
        if (player.hp <= -1 * player.maxHp) {
            const bleedRoll = evaluateGurpsRoll(player.ht + fitBonus);
            if (!bleedRoll.success) {
                player.hp -= 1;
                logFn(
                    `Unconscious and bleeding at ${player.hp} HP (failed HT stabilization ${bleedRoll.roll} vs ${player.ht + fitBonus})!`,
                    'warn'
                );
                processSubZeroInjuryChecks(player, player.hp + 1, 0, 'exsanguination while unconscious', logFn, true, worldTime);
                if (!player.isDead && !hasNearbyThreats && player.unconsciousTurns <= 1) {
                    player.isDead = true;
                    player.deathCause = `Bled out unconscious in the dark at ${player.hp} HP (below -1×HP with no allies to render First Aid)`;
                    logFn(`With no companions to bind your wounds below -1×HP, you never regain consciousness.`, 'warn');
                }
            } else {
                player.unconsciousTurns -= 1;
                if (player.unconsciousTurns <= 0 && !hasNearbyThreats) {
                    const wakeRoll = evaluateGurpsRoll(player.ht + fitBonus - 2);
                    if (wakeRoll.success) {
                        player.isUnconscious = false;
                        player.unconsciousTurns = 0;
                        logFn(
                            `Against the odds, you stabilize and groggily regain consciousness at ${player.hp} HP (rolled ${wakeRoll.roll} vs ${player.ht + fitBonus - 2})!`,
                            'system'
                        );
                    } else {
                        player.isDead = true;
                        player.deathCause = `Succumbed to shock and blood loss while unconscious at ${player.hp} HP`;
                        logFn(`Unconscious below -1×HP, your breathing slows and stops in the dungeon dark.`, 'warn');
                    }
                }
            }
        } else {
            player.unconsciousTurns -= 1;
            if (player.unconsciousTurns <= 0) {
                const wakeRoll = evaluateGurpsRoll(player.ht + fitBonus + crBonus);
                if (wakeRoll.success) {
                    player.isUnconscious = false;
                    player.unconsciousTurns = 0;
                    logFn(
                        `You groan and regain consciousness on the cold stones at ${player.hp} HP (rolled ${wakeRoll.roll} vs ${player.ht + fitBonus + crBonus})!`,
                        'system'
                    );
                } else {
                    player.unconsciousTurns = 2;
                    logFn(
                        `Still unconscious at ${player.hp} HP (rolled ${wakeRoll.roll} vs ${player.ht + fitBonus + crBonus})...`,
                        'warn'
                    );
                }
            }
        }
    }
}

export function resolvePlayerMeleeAttack({
    player,
    target,
    onTargetSlain,
    logFn,
    worldTime = 0
}) {
    pruneActorWorldTimeStates(player, worldTime);
    pruneActorWorldTimeStates(target, worldTime);

    const w = player.equippedWeapon;
    // Mark unbalanced weapon usage so it cannot Parry for the next 1.0s (GURPS 4e B269)
    if (w && w.unbalanced) {
        player.unbalancedAttackUntil = worldTime + ENERGY_PER_SECOND;
        player.attackedWithUnbalanced = true;
    }

    const shockMod = hasAdvantage(player, 'high_pain_threshold') ? 0 : (player.shockPenalty || 0);
    const effectiveSkill = Math.max(3, player.weaponSkill + shockMod);
    const shockNote = shockMod < 0 ? ` [${shockMod} Shock]` : '';

    const atk = evaluateGurpsRoll(effectiveSkill);
    target.alerted = true;

    if (!atk.success) {
        const critFailNote = atk.isCritFailure ? ' (CRITICAL MISS — you lose your balance!)' : '';
        logFn(
            `You swing ${player.weaponName} at ${target.name} (rolled ${atk.roll} vs ${effectiveSkill}${shockNote}) and miss!${critFailNote}`,
            'combat'
        );
        return { hit: false, slain: false };
    }

    if (!atk.isCritSuccess) {
        const bestDef = chooseBestActiveDefense({
            defender: target,
            attackerHasWeapon: Boolean(w),
            isPlayer: false,
            worldTime
        });
        if (bestDef) {
            recordDefenseUsage(target, bestDef, worldTime);

            const def = evaluateGurpsRoll(bestDef.target);
            const noteSuffix = bestDef.notes.length > 0 ? ` [${bestDef.notes.join(', ')}]` : '';
            const itemClause = bestDef.itemName ? ` with ${bestDef.itemName}` : '';

            if (def.success) {
                const verb = bestDef.type === 'PARRY'
                    ? 'Parries'
                    : (bestDef.type === 'BLOCK' ? 'Blocks' : 'Dodges');
                logFn(
                    `You strike at ${target.name} (${atk.roll} vs ${effectiveSkill}${shockNote}), but it ${verb}${itemClause} (rolled ${def.roll} vs ${bestDef.label} ${bestDef.target}${noteSuffix})!`,
                    'combat'
                );
                return { hit: false, slain: false };
            }

            if (isAllOutDefenseActive(target, worldTime)) {
                const secondDef = chooseBestActiveDefense({
                    defender: target,
                    attackerHasWeapon: Boolean(w),
                    isPlayer: false,
                    worldTime,
                    excludedTypes: [bestDef.type]
                });
                if (secondDef) {
                    recordDefenseUsage(target, secondDef, worldTime);
                    const def2 = evaluateGurpsRoll(secondDef.target);
                    if (def2.success) {
                        const verb2 = secondDef.type === 'PARRY'
                            ? 'Parries'
                            : (secondDef.type === 'BLOCK' ? 'Blocks' : 'Dodges');
                        const itemClause2 = secondDef.itemName ? ` with ${secondDef.itemName}` : '';
                        const noteSuffix2 = secondDef.notes.length > 0 ? ` [${secondDef.notes.join(', ')}]` : '';
                        logFn(
                            `You strike at ${target.name} (${atk.roll} vs ${effectiveSkill}${shockNote}) past its ${bestDef.label}, but it uses Double Defense and ${verb2}${itemClause2} (rolled ${def2.roll} vs ${secondDef.label} ${secondDef.target}${noteSuffix2})!`,
                            'combat'
                        );
                        return { hit: false, slain: false };
                    }
                }
            }
        }
    }

    const stBonusMod = Math.floor((player.st - 11) / 2);
    const dmgDie = w ? w.dmgDie : 1;
    const dmgMod = (w ? w.dmgMod : -3) + stBonusMod;
    const dmgType = w ? w.dmgType : 'cr';

    const basicDmg = atk.isCritSuccess
        ? Math.max(1, dmgDie * 6 + dmgMod)
        : rollBasicDamage(dmgDie, dmgMod, dmgType);

    const penetrating = Math.max(0, basicDmg - target.dr);
    const injury = computeInjury(penetrating, dmgType);
    const mult = WOUNDING_MULTIPLIERS[dmgType] ?? 1.0;

    const prevHp = target.hp;
    target.hp -= injury;

    const critTag = atk.isCritSuccess ? 'CRITICAL HIT! ' : '';
    const multNote = mult !== 1.0 && penetrating > 0 ? ` ×${mult} ${dmgType}` : ` ${dmgType}`;

    if (injury <= 0) {
        logFn(
            `${critTag}Your ${player.weaponName} strikes ${target.name} (${basicDmg} basic vs DR ${target.dr}) — fails to penetrate armor!`,
            'combat'
        );
        return { hit: true, slain: false };
    }

    processSubZeroInjuryChecks(target, prevHp, injury, 'your blow', logFn, false, worldTime);

    const unlivingFightPastZero = target.typeId === 'skeleton' || target.typeId === 'gargoyle';
    if (!target.isDead && target.hp <= 0) {
        if (!unlivingFightPastZero) {
            const multBelow = Math.floor(Math.abs(target.hp) / target.maxHp);
            const koCheck = evaluateGurpsRoll(target.ht - multBelow);
            if (!koCheck.success) {
                target.isDead = true;
            }
        }
    }

    if (target.isDead) {
        const dropNotice = onTargetSlain ? onTargetSlain(target) : '';
        logFn(
            `${critTag}You hit ${target.name} for ${injury} injury (${basicDmg} - ${target.dr} DR${multNote}) → ${target.name} is slain at ${target.hp}/${target.maxHp} HP!${dropNotice}`,
            'system'
        );
        return { hit: true, slain: true };
    }

    const condTag = target.hp <= 0 ? ` [STAGGERING at ${target.hp}/${target.maxHp} HP!]` : ` (${target.hp}/${target.maxHp} HP)`;
    logFn(
        `${critTag}You hit ${target.name} for ${injury} injury (${basicDmg} - ${target.dr} DR${multNote})${condTag}.`,
        'combat'
    );
    return { hit: true, slain: false };
}

export function resolveInhabitantMeleeAttack({
    attacker,
    player,
    logFn,
    worldTime = 0
}) {
    pruneActorWorldTimeStates(attacker, worldTime);
    pruneActorWorldTimeStates(player, worldTime);

    if (player.isDead) return;

    if (attacker.isStunned) {
        const rec = evaluateGurpsRoll(attacker.ht);
        if (rec.success) {
            attacker.isStunned = false;
            logFn(`${attacker.name} shakes off its stun!`, 'combat');
        }
        return;
    }

    const attackerWeapon = attacker.equippedWeapon
        || (attacker.equippedWeaponId ? ITEM_TEMPLATES[attacker.equippedWeaponId] : null);
    if (attackerWeapon && attackerWeapon.unbalanced) {
        attacker.unbalancedAttackUntil = worldTime + ENERGY_PER_SECOND;
        attacker.attackedWithUnbalanced = true;
    }

    const shockMod = attacker.shockPenalty || 0;
    const effSkill = Math.max(3, attacker.skill + shockMod);
    const shockNote = shockMod < 0 ? ` [${shockMod} Shock]` : '';

    const atk = evaluateGurpsRoll(effSkill);
    if (!atk.success) {
        logFn(
            `${attacker.name} lunges with ${attacker.weapon} (rolled ${atk.roll} vs ${effSkill}${shockNote}) and misses.`,
            'combat'
        );
        return;
    }

    let failedDefenseSummary = '';
    if (!atk.isCritSuccess && !player.isUnconscious) {
        const bestDef = chooseBestActiveDefense({
            defender: player,
            attackerHasWeapon: Boolean(attackerWeapon),
            isPlayer: true,
            worldTime
        });

        if (bestDef) {
            recordDefenseUsage(player, bestDef, worldTime);

            const def = evaluateGurpsRoll(bestDef.target);
            const noteSuffix = bestDef.notes.length > 0 ? ` [${bestDef.notes.join(', ')}]` : '';
            const withClause = bestDef.itemName ? ` with ${bestDef.itemName}` : '';

            if (def.success) {
                logFn(
                    `${attacker.name} strikes (${atk.roll} vs ${effSkill}${shockNote}), but you ${bestDef.label}${withClause}! (rolled ${def.roll} vs ${bestDef.label} ${bestDef.target}${noteSuffix}).`,
                    'system'
                );
                return;
            }

            if (isAllOutDefenseActive(player, worldTime)) {
                const secondDef = chooseBestActiveDefense({
                    defender: player,
                    attackerHasWeapon: Boolean(attackerWeapon),
                    isPlayer: true,
                    worldTime,
                    excludedTypes: [bestDef.type]
                });
                if (secondDef) {
                    recordDefenseUsage(player, secondDef, worldTime);
                    const def2 = evaluateGurpsRoll(secondDef.target);
                    const noteSuffix2 = secondDef.notes.length > 0 ? ` [${secondDef.notes.join(', ')}]` : '';
                    const withClause2 = secondDef.itemName ? ` with ${secondDef.itemName}` : '';

                    if (def2.success) {
                        logFn(
                            `${attacker.name} strikes (${atk.roll} vs ${effSkill}${shockNote}) past your ${bestDef.label} (${def.roll} vs ${bestDef.target}), but Double Defense saves you — you ${secondDef.label}${withClause2}! (rolled ${def2.roll} vs ${secondDef.label} ${secondDef.target}${noteSuffix2}).`,
                            'system'
                        );
                        return;
                    }
                    failedDefenseSummary = ` (${bestDef.label} failed: ${def.roll} vs ${bestDef.target}${noteSuffix}; Double Defense ${secondDef.label} failed: ${def2.roll} vs ${secondDef.target}${noteSuffix2})`;
                } else {
                    failedDefenseSummary = ` (${bestDef.label} failed: ${def.roll} vs ${bestDef.target}${noteSuffix})`;
                }
            } else {
                failedDefenseSummary = ` (${bestDef.label} failed: ${def.roll} vs ${bestDef.target}${noteSuffix})`;
            }
        }
    }

    const dmgType = attacker.dmgType || 'cr';
    const basicDmg = atk.isCritSuccess
        ? Math.max(1, attacker.dmgDie * 6 + attacker.dmgMod)
        : rollBasicDamage(attacker.dmgDie, attacker.dmgMod, dmgType);

    const penetrating = Math.max(0, basicDmg - player.dr);
    const injury = computeInjury(penetrating, dmgType);
    const mult = WOUNDING_MULTIPLIERS[dmgType] ?? 1.0;
    const critTag = atk.isCritSuccess ? 'CRITICAL HIT! ' : '';
    const helplessTag = player.isUnconscious ? ' [Helpless]' : '';

    if (injury <= 0) {
        logFn(
            `${critTag}${attacker.name}'s ${attacker.weapon} glances off your armor${failedDefenseSummary} (${basicDmg} basic vs DR ${player.dr}).`,
            'combat'
        );
        return;
    }

    const prevHp = player.hp;
    player.hp -= injury;

    const multNote = mult !== 1.0 ? ` ×${mult} ${dmgType}` : ` ${dmgType}`;
    logFn(
        `${critTag}${attacker.name} hits you${helplessTag}${failedDefenseSummary} with ${attacker.weapon} for ${basicDmg} basic (${player.dr} DR${multNote}) → ${injury} HP injury! [HP: ${player.hp}/${player.maxHp}]`,
        'warn'
    );

    processSubZeroInjuryChecks(player, prevHp, injury, `${attacker.name}'s ${attacker.weapon}`, logFn, true, worldTime);
}