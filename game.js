// game.js

import { TILE_TYPES } from './tiles.js';
import { HEX_DIRECTIONS, KEY_TO_DIR, KEYMAP } from './keymap.js';
import { DungeonGenerator } from './dungen.js';
import { INHABITANT_ARCHETYPES } from './inhabitant_archetypes.js';
import { ITEM_TEMPLATES, isStackableItem, createItemInstance } from './item_templates.js';
import {
    ENERGY_PER_SECOND,
    evaluateGurpsRoll,
    getVitalCondition,
    ensureCombatFields,
    pruneActorWorldTimeStates,
    isAllOutDefenseActive,
    resetActorRoundDefenses,
    checkConsciousnessForActiveManeuver,
    tickPlayerCombatEffectsOnTurnEnd,
    resolvePlayerMeleeAttack,
    resolveInhabitantMeleeAttack
} from './combat.js';
import {
    PURCHASABLE_ADVANTAGES,
    getBaseDamageForSt,
    computeSkillRelativeOffset,
    getNextSkillLevelCost,
    resolveWeaponSkillMapping,
    createInitialCharacterTraits,
    hasAdvantage,
    getControllingAttributeValue,
    getSkillEffectiveLevel,
    formatSkillRelativeLabel,
    computeCharacterPointBreakdown
} from './character.js';

/**
 * =========================================================================
 * DEVELOPER CONFIGURATION
 * Set DEBUG_MODE = true to enable omniscient map reveal ([V] / Reveal button)
 * and debug telemetry badge. When false, map reveal is hidden & disabled.
 * =========================================================================
 */
const DEBUG_MODE = false;
const APP_VERSION = 'v0.1.0';

/**
 * GURPS-Inspired 80x80 Hex Roguelike Prototype
 * Pointy-Top Hexagonal Grid using Odd-R Offset Coordinates (col, row)
 * Mapped seamlessly to Axial (q, r) for exact hex geometry, FOV raycasting & distance!
 * 1 Hex = 1 Yard | 1 Combat Turn = 1 Second
 */

// =========================================================================
// 1. HEX MATH: ODD-R OFFSET (80x80 ARRAY) <-> AXIAL (q, r)
// =========================================================================

const MAP_COLS = 80;
const MAP_ROWS = 80;
const SQRT3 = Math.sqrt(3);

function inBounds(col, row) {
    return col >= 0 && col < MAP_COLS && row >= 0 && row < MAP_ROWS;
}

function offsetToAxial(col, row) {
    const q = col - ((row - (row & 1)) >> 1);
    const r = row;
    return { q, r };
}

function axialToOffset(q, r) {
    const col = q + ((r - (r & 1)) >> 1);
    const row = r;
    return { col, row };
}

function getNeighborOffset(col, row, dirKey) {
    const d = HEX_DIRECTIONS[dirKey];
    const ax = offsetToAxial(col, row);
    return axialToOffset(ax.q + d.dq, ax.r + d.dr);
}

function offsetDistance(c1, r1, c2, r2) {
    const a = offsetToAxial(c1, r1);
    const b = offsetToAxial(c2, r2);
    return (Math.abs(a.q - b.q) + Math.abs(a.q + a.r - b.q - b.r) + Math.abs(a.r - b.r)) / 2;
}

function cubeRound(fracQ, fracR, fracS) {
    let q = Math.round(fracQ);
    let r = Math.round(fracR);
    let s = Math.round(fracS);
    const qDiff = Math.abs(q - fracQ);
    const rDiff = Math.abs(r - fracR);
    const sDiff = Math.abs(s - fracS);
    if (qDiff > rDiff && qDiff > sDiff) {
        q = -r - s;
    } else if (rDiff > sDiff) {
        r = -q - s;
    } else {
        s = -q - r;
    }
    return { q, r };
}

function offsetLineDraw(c1, r1, c2, r2) {
    const N = offsetDistance(c1, r1, c2, r2);
    if (N === 0) return [{ col: c1, row: r1 }];
    const a = offsetToAxial(c1, r1);
    const b = offsetToAxial(c2, r2);
    const aS = -a.q - a.r;
    const bS = -b.q - b.r;
    const results = [];
    for (let i = 0; i <= N; i++) {
        const t = i / N;
        const fq = a.q + (b.q - a.q) * t + 1e-6;
        const fr = a.r + (b.r - a.r) * t + 1e-6;
        const fs = aS + (bS - aS) * t - 2e-6;
        const rounded = cubeRound(fq, fr, fs);
        results.push(axialToOffset(rounded.q, rounded.r));
    }
    return results;
}

function offsetToPixel(col, row, size) {
    const x = size * SQRT3 * (col + 0.5 * (row & 1));
    const y = size * 1.5 * row;
    return { x, y };
}

function pixelToOffset(x, y, size) {
    const q = ((SQRT3 / 3) * x - (1 / 3) * y) / size;
    const r = ((2 / 3) * y) / size;
    const rounded = cubeRound(q, r, -q - r);
    return axialToOffset(rounded.q, rounded.r);
}

// =========================================================================
// 2. GAME STATE & OOP DUNGEON GENERATOR INSTANCE
// =========================================================================

const dungeonGenerator = new DungeonGenerator({
    cols: MAP_COLS,
    rows: MAP_ROWS,
    hexMath: {
        getNeighborOffset,
        offsetDistance,
        offsetLineDraw
    },
    discoveryOptions: {
        spawnChance: 0.80,
        secondDiscoveryChance: 0.45
    }
});

const initialTraits = createInitialCharacterTraits();

const state = {
    level: null,
    grid: [],
    rooms: [],
    caverns: [],
    inhabitants: [],
    discoveries: [],
    stairsUp: { col: 10, row: 10 },
    stairsDown: { col: 60, row: 60 },
    registries: {
        TILE_TYPES,
        ITEM_TEMPLATES,
        INHABITANT_ARCHETYPES
    },
    player: {
        name: 'Vaelen the Delver',
        archetype: 'Guild Scout-Swordsman (TL3)',
        col: 10,
        row: 10,
        facing: 'E',
        st: 11,
        dx: 12,
        iq: 10,
        ht: 11,
        will: 10,
        per: 10,
        hp: 11,
        maxHp: 11,
        fp: 11,
        maxFp: 11,
        // GURPS 4e Skills, Advantages, Disadvantages & CP
        advantages: initialTraits.advantages,
        disadvantages: initialTraits.disadvantages,
        skills: initialTraits.skills,
        unspentCp: 0,
        totalCpEarned: 0,
        bonusHp: 0,
        bonusFp: 0,
        bonusMove: 0,
        bonusWill: 0,
        bonusPer: 0,
        discoveriesFound: [],
        sensedDangerUids: [],
        baseSkill: 12,
        baseDodge: 8,
        baseMove: 5,
        dr: 2,
        db: 0,
        weaponSkill: 11,
        shieldSkill: 8,
        activeWeaponSkillName: 'Broadsword',
        weaponName: 'Broadsword',
        basicSpeed: 5.75,
        basicMove: 5,
        dodge: 8,
        parry: 8,
        parryUnbalanced: false,
        block: 0,
        dodgesThisTurn: 0,
        parriesThisTurn: 0,
        blocksThisTurn: 0,
        attackedWithUnbalanced: false,
        dodgeTimestamps: [],
        parryTimestamps: [],
        blockTimestamps: [],
        unbalancedAttackUntil: 0,
        shockExpiresAt: 0,
        allOutDefenseUntil: 0,
        allOutDefenseType: 'NONE',
        nextConsciousnessCheckTime: 0,
        lastStunRecoveryRollTime: -Infinity,
        energy: 0,
        energyRate: 1.0,
        pendingStepDiscount: 0,
        pendingStepTime: -Infinity,
        equippedWeapon: null,
        equippedArmor: null,
        equippedOffhand: null,
        inventory: [],
        hunger: 1000,
        maxHunger: 1000,
        lightSourceName: 'Torch',
        lightRadius: 3,
        // GURPS 4e Combat & Sub-Zero HP state
        shockPenalty: 0,
        isStunned: false,
        isUnconscious: false,
        unconsciousTurns: 0,
        isDead: false,
        deathCause: '',
        highestDeathThresholdChecked: 0,
        kills: 0
    },
    turn: 1,
    worldTime: 0,
    lastWholeSecondTick: 0,
    elapsedSeconds: 0,
    dungeonLevel: 1,
    revealAll: false,
    minimapOpen: false,
    inventoryOpen: false,
    characterSheetOpen: false,
    characterSheetTab: 'SHEET', // 'SHEET' | 'ADVANCE' | 'JOURNAL'
    discoveryToastOpen: false,
    quaffOpen: false,
    eatOpen: false,
    pickupOpen: false,
    deathModalShown: false,
    selectedItemUid: null,
    selectedItemSource: null, // 'INVENTORY' | 'GROUND'
    lookMode: false,
    lookCursor: { col: 10, row: 10 },
    awaitingDoorDirection: false,
    camera: {
        x: 0,
        y: 0,
        targetX: 0,
        targetY: 0,
        hexSize: 26
    },
    hoveredHex: null,
    bumpAnim: {
        dx: 0,
        dy: 0,
        progress: 0
    }
};

// =========================================================================
// 3. LEVEL GENERATION BRIDGE, [C] CHARACTER SHEET MODAL & HELPERS
// =========================================================================

function isLivingInhabitant(ent) {
    return Boolean(ent && !ent.isDead);
}

function getCell(col, row) {
    if (state.level) return state.level.getCell(col, row);
    if (!inBounds(col, row) || !state.grid || !state.grid[row]) return null;
    return state.grid[row][col] || null;
}

function getInhabitantAt(col, row) {
    return state.inhabitants.find(ent => ent.col === col && ent.row === row && isLivingInhabitant(ent)) || null;
}

function addItemToInventory(item) {
    if (!item) return;
    if (isStackableItem(item)) {
        const existing = state.player.inventory.find(
            it => it.templateId === item.templateId && isStackableItem(it)
        );
        if (existing) {
            existing.qty = (existing.qty || 1) + (item.qty || 1);
            return existing;
        }
    }
    item.qty = item.qty || 1;
    state.player.inventory.push(item);
    return item;
}

function addItemToList(list, item) {
    if (!item || !Array.isArray(list)) return;
    if (isStackableItem(item)) {
        const existing = list.find(
            it => it.templateId === item.templateId && isStackableItem(it)
        );
        if (existing) {
            existing.qty = (existing.qty || 1) + (item.qty || 1);
            return existing;
        }
    }
    item.qty = item.qty || 1;
    list.push(item);
    return item;
}

/**
 * Injects "[C] Character" into the top toolbar next to "[I] Gear" (and updates bottom key hint bar)
 * so pressing 'c' or clicking opens the full GURPS 4e Character Sheet without touching index.html.
 */
function ensureCharacterToolbarButton() {
    let btn = document.getElementById('btnCharacterSheet');
    if (!btn) {
        const invBtn = document.getElementById('btnInventory');
        if (invBtn && invBtn.parentElement) {
            btn = document.createElement('button');
            btn.id = 'btnCharacterSheet';
            btn.type = 'button';
            btn.className = 'px-2.5 py-1 rounded bg-purple-500/15 hover:bg-purple-500/25 border border-purple-400/40 text-purple-200 text-xs font-mono font-semibold transition-colors';
            btn.innerHTML = `[C] Character <span id="hudCpBadge" class="ml-1 px-1.5 py-0.2 rounded bg-amber-500/20 text-amber-300 font-bold">0 CP</span>`;
            btn.addEventListener('click', () => toggleCharacterSheetModal());
            invBtn.insertAdjacentElement('afterend', btn);
        }
    }
    return btn;
}

/** Modal popup announcing a newly revealed Discovery Feature (+1 CP & lore vignette) */
function ensureDiscoveryModalDom() {
    let overlay = document.getElementById('gurpsDiscoveryOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'gurpsDiscoveryOverlay';
    overlay.className = 'hidden fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4';
    overlay.innerHTML = `
        <div class="max-w-lg w-full bg-[#0d1117] border-2 border-amber-400/70 rounded-lg shadow-2xl p-6 text-slate-200 font-mono">
            <div class="flex items-center justify-between border-b border-amber-400/30 pb-3 mb-4">
                <div>
                    <div class="text-[10px] uppercase tracking-widest text-amber-400 font-bold">Dungeon Discovery // Exploration Milestone</div>
                    <h2 id="discModalTitle" class="text-lg font-bold text-slate-100 mt-0.5">Discovery</h2>
                </div>
                <div class="flex items-center gap-2">
                    <span id="discModalGlyph" class="text-2xl font-bold px-2.5 py-1 rounded bg-[#161d29] border border-amber-400/40">?</span>
                    <span id="discModalCp" class="px-2.5 py-1 rounded bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 font-bold text-xs">+1 CP</span>
                </div>
            </div>
            <p id="discModalDesc" class="text-xs text-slate-200 leading-relaxed bg-[#141a24] border border-[#243044] rounded p-3.5 mb-5"></p>
            <div class="flex items-center justify-between gap-3">
                <button id="btnDiscOpenSheet" type="button"
                    class="flex-1 py-2 px-3 rounded bg-purple-500/20 hover:bg-purple-500/30 border border-purple-400/50 text-purple-200 font-semibold text-xs">
                    Open Character Sheet [C]
                </button>
                <button id="btnDiscContinue" type="button"
                    class="flex-1 py-2 px-3 rounded bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/60 text-amber-200 font-bold text-xs">
                    Continue Delving [Enter / Esc]
                </button>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);

    document.getElementById('btnDiscContinue').addEventListener('click', () => {
        closeDiscoveryModal();
    });
    document.getElementById('btnDiscOpenSheet').addEventListener('click', () => {
        closeDiscoveryModal();
        state.characterSheetTab = 'SHEET';
        toggleCharacterSheetModal(true);
    });
    return overlay;
}

function showDiscoveryModal(feature) {
    const overlay = ensureDiscoveryModalDom();
    document.getElementById('discModalTitle').textContent = feature.name;
    const glyphEl = document.getElementById('discModalGlyph');
    glyphEl.textContent = feature.glyph;
    glyphEl.style.color = feature.color;
    document.getElementById('discModalCp').textContent = `+${feature.cpAward} CP`;
    document.getElementById('discModalDesc').textContent = feature.description;

    state.discoveryToastOpen = true;
    overlay.classList.remove('hidden');
}

function closeDiscoveryModal() {
    const overlay = document.getElementById('gurpsDiscoveryOverlay');
    if (overlay) overlay.classList.add('hidden');
    state.discoveryToastOpen = false;
    canvas.focus();
}

/**
 * GURPS 4e Attribute & Secondary Characteristic Upgrades for the Character Sheet
 */
const GURPS_STAT_UPGRADES = [
    {
        id: 'hp',
        name: '+1 Hit Point (Extra HP)',
        cost: 2,
        ref: 'B16',
        desc: 'Raises Max HP & current HP by +1, expanding Major Wound and negative Death Check thresholds.',
        apply(p) {
            p.bonusHp += 1;
            p.maxHp += 1;
            p.hp += 1;
        }
    },
    {
        id: 'fp',
        name: '+1 Fatigue Point (Extra FP)',
        cost: 3,
        ref: 'B16',
        desc: 'Raises Max FP & current FP by +1.',
        apply(p) {
            p.bonusFp += 1;
            p.maxFp += 1;
            p.fp += 1;
        }
    },
    {
        id: 'move',
        name: '+1 Basic Move',
        cost: 5,
        ref: 'B17',
        desc: 'Increases tactical movement speed by +1 hex/yard per 1-second turn.',
        apply(p) {
            p.bonusMove += 1;
        }
    },
    {
        id: 'per',
        name: '+1 Perception (Per)',
        cost: 5,
        ref: 'B16',
        desc: 'Raises Per by +1 (improves Danger Sense, Observation, and Subterranean Survival).',
        apply(p) {
            p.bonusPer += 1;
        }
    },
    {
        id: 'will',
        name: '+1 Will',
        cost: 5,
        ref: 'B16',
        desc: 'Raises Will by +1 against subterranean dread and mental effects.',
        apply(p) {
            p.bonusWill += 1;
        }
    },
    {
        id: 'st',
        name: '+1 Strength (ST)',
        cost: 10,
        ref: 'B14',
        desc: 'Raises ST by +1 (increases Basic Lift, Thrust/Swing base damage, and +1 Max HP).',
        apply(p) {
            p.st += 1;
            p.maxHp += 1;
            p.hp += 1;
        }
    },
    {
        id: 'ht',
        name: '+1 Health (HT)',
        cost: 10,
        ref: 'B15',
        desc: 'Raises HT by +1 (improves Consciousness, Major Wound & Death Checks, +1 Max FP, +0.25 Basic Speed).',
        apply(p) {
            p.ht += 1;
            p.maxFp += 1;
            p.fp += 1;
        }
    },
    {
        id: 'iq',
        name: '+1 Intelligence (IQ)',
        cost: 20,
        ref: 'B15',
        desc: 'Raises IQ, Will, Per, and all IQ/Per-based skills (Lockpicking, Observation, First Aid, Lore) by +1.',
        apply(p) {
            p.iq += 1;
        }
    },
    {
        id: 'dx',
        name: '+1 Dexterity (DX)',
        cost: 20,
        ref: 'B15',
        desc: 'Raises DX, all melee weapon & stealth skills by +1, and +0.25 Basic Speed.',
        apply(p) {
            p.dx += 1;
        }
    }
];

/**
 * Builds the comprehensive GURPS 4th Edition Character Sheet Modal ([C])
 */
function ensureCharacterSheetModalDom() {
    let overlay = document.getElementById('gurpsCharacterSheetOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'gurpsCharacterSheetOverlay';
    overlay.className = 'hidden fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-3 md:p-5';
    overlay.innerHTML = `
        <div class="max-w-5xl w-full max-h-[92vh] flex flex-col bg-[#0b0f16] border border-amber-400/40 rounded-lg shadow-2xl text-slate-200 font-mono overflow-hidden">
            <!-- Header Bar -->
            <div class="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 bg-[#111722] border-b border-[#1e293b]">
                <div>
                    <div class="text-[10px] uppercase tracking-widest text-amber-400 font-bold">GURPS 4th Edition // Official Character Record</div>
                    <div class="flex items-baseline gap-2.5 mt-0.5">
                        <h2 id="csCharName" class="text-base md:text-lg font-bold text-slate-100">Vaelen the Delver</h2>
                        <span id="csCharArchetype" class="text-xs text-slate-400">Guild Scout-Swordsman (TL3)</span>
                    </div>
                </div>
                <div class="flex items-center gap-2.5">
                    <div id="csPointTotalBadge" class="px-2.5 py-1 rounded bg-[#182132] border border-slate-600/60 text-slate-200 text-xs font-semibold">
                        100 pts
                    </div>
                    <div id="csUnspentBadge" class="px-2.5 py-1 rounded bg-amber-500/20 border border-amber-400/50 text-amber-300 text-xs font-bold">
                        0 Unspent CP
                    </div>
                    <button id="btnCloseCharacterSheet" type="button"
                        class="px-2.5 py-1 rounded bg-[#1b2332] hover:bg-[#28354b] border border-slate-600/40 text-slate-300 text-xs">
                        Close [C / Esc]
                    </button>
                </div>
            </div>

            <!-- Navigation Tabs -->
            <div class="flex items-center justify-between px-5 py-2 bg-[#0e131d] border-b border-[#1b2434] text-xs">
                <div class="flex items-center gap-2">
                    <button id="csTabSheet" type="button" data-cs-tab="SHEET"
                        class="px-3 py-1.5 rounded font-semibold transition-colors">
                        [1] Character Sheet
                    </button>
                    <button id="csTabAdvance" type="button" data-cs-tab="ADVANCE"
                        class="px-3 py-1.5 rounded font-semibold transition-colors">
                        [2] Spend CP (Traits &amp; Stats)
                    </button>
                    <button id="csTabJournal" type="button" data-cs-tab="JOURNAL"
                        class="px-3 py-1.5 rounded font-semibold transition-colors">
                        [3] Discovery Journal
                    </button>
                </div>
                <div id="csPointBreakdownLine" class="hidden lg:block text-[11px] text-slate-400"></div>
            </div>

            <!-- Scrollable Content Body -->
            <div id="csModalBody" class="p-4 md:p-5 overflow-y-auto text-xs space-y-4"></div>
        </div>
    `;
    document.body.appendChild(overlay);

    document.getElementById('btnCloseCharacterSheet').addEventListener('click', () => {
        toggleCharacterSheetModal(false);
    });

    overlay.querySelectorAll('[data-cs-tab]').forEach(tabBtn => {
        tabBtn.addEventListener('click', () => {
            state.characterSheetTab = tabBtn.getAttribute('data-cs-tab');
            renderCharacterSheetModal();
        });
    });

    return overlay;
}

function toggleCharacterSheetModal(forceState = null) {
    if (state.player.isDead && forceState !== false) return;
    const nextState = forceState !== null ? forceState : !state.characterSheetOpen;
    const overlay = ensureCharacterSheetModalDom();

    if (nextState) {
        if (state.inventoryOpen) toggleInventoryModal(false);
        if (state.quaffOpen) toggleQuaffModal(false);
        if (state.eatOpen) toggleEatModal(false);
        if (state.pickupOpen) togglePickupModal(false);
        if (state.minimapOpen) toggleMinimap(false);
        if (state.lookMode) toggleLookMode(false);
        if (state.discoveryToastOpen) closeDiscoveryModal();

        state.characterSheetOpen = true;
        overlay.classList.remove('hidden');
        renderCharacterSheetModal();
    } else {
        state.characterSheetOpen = false;
        overlay.classList.add('hidden');
        canvas.focus();
    }
}

function raiseSkillWithCp(skillId) {
    const p = state.player;
    const sk = p.skills.find(s => s.id === skillId);
    if (!sk) return;

    const cost = getNextSkillLevelCost(sk.points);
    if (p.unspentCp < cost) {
        logMessage(`Need ${cost} CP to raise ${sk.name} (you have ${p.unspentCp} CP).`, 'warn');
        return;
    }

    p.unspentCp -= cost;
    sk.points += cost;
    recalculatePlayerStats();
    updateHUD();
    const newLvl = getSkillEffectiveLevel(p, sk.id);
    logMessage(`Raised ${sk.name} to ${newLvl} (${formatSkillRelativeLabel(sk)}, [${sk.points} pts]) for ${cost} CP!`, 'system');
    renderCharacterSheetModal();
}

function buyStatUpgradeWithCp(upgradeId) {
    const upg = GURPS_STAT_UPGRADES.find(u => u.id === upgradeId);
    if (!upg) return;
    if (state.player.unspentCp < upg.cost) {
        logMessage(`Need ${upg.cost} CP for ${upg.name} (you have ${state.player.unspentCp} CP).`, 'warn');
        return;
    }

    state.player.unspentCp -= upg.cost;
    upg.apply(state.player);
    recalculatePlayerStats();
    computeFOV();
    updateHUD();
    logMessage(`Spent ${upg.cost} CP on ${upg.name}!`, 'system');
    renderCharacterSheetModal();
}

function buyNewAdvantageWithCp(advId) {
    const p = state.player;
    if (hasAdvantage(p, advId)) return;
    const tpl = PURCHASABLE_ADVANTAGES.find(a => a.id === advId);
    if (!tpl) return;
    if (p.unspentCp < tpl.points) {
        logMessage(`Need ${tpl.points} CP to acquire ${tpl.name}.`, 'warn');
        return;
    }

    p.unspentCp -= tpl.points;
    p.advantages.push({ ...tpl });
    recalculatePlayerStats();
    computeFOV();
    updateHUD();
    logMessage(`Acquired Advantage: ${tpl.name} [${tpl.points}]!`, 'system');
    renderCharacterSheetModal();
}

function buyOffDisadvantageWithCp(disId) {
    const p = state.player;
    const idx = p.disadvantages.findIndex(d => d.id === disId);
    if (idx === -1) return;
    const dis = p.disadvantages[idx];
    const buyOffCost = Math.abs(dis.points);

    if (p.unspentCp < buyOffCost) {
        logMessage(`Need ${buyOffCost} CP to buy off ${dis.name}.`, 'warn');
        return;
    }

    p.unspentCp -= buyOffCost;
    p.disadvantages.splice(idx, 1);
    recalculatePlayerStats();
    updateHUD();
    logMessage(`Bought off Disadvantage: ${dis.name} for ${buyOffCost} CP!`, 'system');
    renderCharacterSheetModal();
}

function renderCharacterSheetModal() {
    const p = state.player;
    recalculatePlayerStats();

    const pts = computeCharacterPointBreakdown(p);
    document.getElementById('csCharName').textContent = p.name;
    document.getElementById('csCharArchetype').textContent = p.archetype;
    document.getElementById('csPointTotalBadge').textContent = `${pts.grandTotal} CP Total (${pts.spentTotal} Spent)`;
    document.getElementById('csUnspentBadge').textContent = `${p.unspentCp} Unspent CP`;
    document.getElementById('csPointBreakdownLine').textContent =
        `Attributes: ${pts.attrPts} • Secondary: ${pts.secPts} • Advantages: +${pts.advPts} • Disadvantages: ${pts.disPts} • Skills: ${pts.skillPts}`;

    // Style active tab button
    document.querySelectorAll('[data-cs-tab]').forEach(btn => {
        const isActive = btn.getAttribute('data-cs-tab') === state.characterSheetTab;
        btn.className = isActive
            ? 'px-3 py-1.5 rounded font-bold bg-amber-500/20 border border-amber-400/60 text-amber-200'
            : 'px-3 py-1.5 rounded font-semibold bg-[#141b27] hover:bg-[#1c2638] border border-[#222e42] text-slate-400';
    });

    const bodyEl = document.getElementById('csModalBody');

    if (state.characterSheetTab === 'SHEET') {
        const dmg = getBaseDamageForSt(p.st);
        const basicLift = Number(((p.st * p.st) / 5).toFixed(1));
        const vital = getVitalCondition(p);

        const stPts = (p.st - 10) * 10;
        const dxPts = (p.dx - 10) * 20;
        const iqPts = (p.iq - 10) * 20;
        const htPts = (p.ht - 10) * 10;

        const advantagesHtml = p.advantages.map(a => `
            <div class="bg-[#0d121b] border border-emerald-500/25 rounded p-2.5">
                <div class="flex items-center justify-between">
                    <span class="font-bold text-emerald-300">
                        ${a.name}
                        <span class="text-[10px] text-slate-500 font-normal ml-1">(${a.kind === 'PERK' ? 'Perk' : a.ref})</span>
                    </span>
                    <span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 font-bold text-[10px]">[${a.points}]</span>
                </div>
                <div class="text-[11px] text-slate-400 mt-1 leading-snug">${a.summary}</div>
            </div>
        `).join('');

        const disadvantagesHtml = p.disadvantages.length === 0
            ? `<div class="italic text-slate-500 bg-[#0d121b] border border-[#1a2232] rounded p-3">No active disadvantages.</div>`
            : p.disadvantages.map(d => `
                <div class="bg-[#0d121b] border border-rose-500/25 rounded p-2.5">
                    <div class="flex items-center justify-between">
                        <span class="font-bold text-rose-300">
                            ${d.name}${d.selfControl ? ` (${d.selfControl})` : ''}
                            <span class="text-[10px] text-slate-500 font-normal ml-1">(${d.ref})</span>
                        </span>
                        <span class="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 font-bold text-[10px]">[${d.points}]</span>
                    </div>
                    <div class="text-[11px] text-slate-400 mt-1 leading-snug">${d.summary}</div>
                </div>
            `).join('');

        const skillsRowsHtml = p.skills.map(sk => {
            const effLvl = getSkillEffectiveLevel(p, sk.id);
            const relLabel = formatSkillRelativeLabel(sk);
            const nextCost = getNextSkillLevelCost(sk.points);
            const nextPoints = sk.points + nextCost;
            const baseAttr = getControllingAttributeValue(p, sk.attr);
            const nextOffset = computeSkillRelativeOffset(sk.difficulty, nextPoints);
            const nextEffLvl = baseAttr + nextOffset;
            const nextRelSign = nextOffset >= 0 ? `+${nextOffset}` : `${nextOffset}`;
            const nextRelLabel = `${sk.attr}${nextRelSign}`;
            const lvlGain = nextEffLvl - effLvl;
            const isDefault = sk.points === 0;
            const canRaise = p.unspentCp >= nextCost;
            const isEquippedSkill =
                sk.name === p.activeWeaponSkillName ||
                (sk.id === 'shield' && p.equippedOffhand && p.equippedOffhand.category === 'SHIELD');

            return `
                <tr class="border-b border-[#182030] hover:bg-[#141c2a] transition-colors">
                    <td class="py-2 pr-2">
                        <div class="flex items-center gap-1.5">
                            <span class="font-bold ${isEquippedSkill ? 'text-amber-300' : 'text-slate-100'}">${sk.name}</span>
                            ${isEquippedSkill ? `<span class="px-1.5 py-0.2 rounded bg-amber-500/20 border border-amber-400/40 text-[9px] text-amber-300 uppercase">Readied</span>` : ''}
                            ${isDefault ? `<span class="px-1.5 py-0.2 rounded bg-slate-800 border border-slate-700 text-[9px] text-slate-400 uppercase">Default</span>` : ''}
                        </div>
                        <div class="text-[10px] text-slate-400">${sk.desc}</div>
                    </td>
                    <td class="py-2 px-2 text-center text-slate-400 whitespace-nowrap">${sk.attr}/${sk.difficulty}</td>
                    <td class="py-2 px-2 text-center text-sky-300 whitespace-nowrap">${relLabel}</td>
                    <td class="py-2 px-2 text-center whitespace-nowrap">
                        <span class="px-2 py-0.5 rounded bg-[#182234] border border-slate-600/50 font-bold text-slate-100">${effLvl}</span>
                    </td>
                    <td class="py-2 px-2 text-center whitespace-nowrap">
                        <span class="px-2 py-0.5 rounded bg-emerald-500/10 border border-emerald-500/30 font-bold text-emerald-300">${nextEffLvl}</span>
                        <span class="text-[10px] text-emerald-400/80 ml-1">(${nextRelLabel})</span>
                    </td>
                    <td class="py-2 px-2 text-center text-slate-400 whitespace-nowrap">[${sk.points}]</td>
                    <td class="py-2 pl-2 text-right whitespace-nowrap">
                        <button type="button" data-raise-skill="${sk.id}" ${canRaise ? '' : 'disabled'}
                            title="Spend ${nextCost} CP to advance ${sk.name} from ${effLvl} to ${nextEffLvl} (${nextRelLabel})"
                            class="px-2 py-1 rounded text-[10px] font-bold ${canRaise ? 'bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/60 text-amber-200 cursor-pointer' : 'bg-[#141a25] border border-[#1f293a] text-slate-500 cursor-not-allowed'}">
                            +${lvlGain} (${nextCost} CP)
                        </button>
                    </td>
                </tr>
            `;
        }).join('');

        bodyEl.innerHTML = `
            <!-- Top Row: Primary Attributes & Secondary Characteristics -->
            <div class="grid grid-cols-1 lg:grid-cols-12 gap-4">
                <!-- Primary Attributes (4 cols) -->
                <div class="lg:col-span-4 bg-[#111722] border border-[#1e293b] rounded-lg p-3.5 space-y-2.5">
                    <div class="flex items-center justify-between border-b border-[#1e293b] pb-1.5">
                        <span class="text-[10px] uppercase tracking-wider text-amber-400 font-bold">Primary Attributes</span>
                        <span class="text-[10px] text-slate-400">[${pts.attrPts} pts]</span>
                    </div>
                    <div class="grid grid-cols-2 gap-2">
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2.5 flex items-center justify-between">
                            <div>
                                <div class="text-[10px] text-slate-400">ST</div>
                                <div class="text-lg font-bold text-slate-100">${p.st}</div>
                            </div>
                            <span class="text-[10px] text-slate-500">[${stPts}]</span>
                        </div>
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2.5 flex items-center justify-between">
                            <div>
                                <div class="text-[10px] text-slate-400">DX</div>
                                <div class="text-lg font-bold text-slate-100">${p.dx}</div>
                            </div>
                            <span class="text-[10px] text-slate-500">[${dxPts}]</span>
                        </div>
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2.5 flex items-center justify-between">
                            <div>
                                <div class="text-[10px] text-slate-400">IQ</div>
                                <div class="text-lg font-bold text-slate-100">${p.iq}</div>
                            </div>
                            <span class="text-[10px] text-slate-500">[${iqPts}]</span>
                        </div>
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2.5 flex items-center justify-between">
                            <div>
                                <div class="text-[10px] text-slate-400">HT</div>
                                <div class="text-lg font-bold text-slate-100">${p.ht}</div>
                            </div>
                            <span class="text-[10px] text-slate-500">[${htPts}]</span>
                        </div>
                    </div>
                    <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2 text-[11px] flex items-center justify-between">
                        <span class="text-slate-400">Base Damage:</span>
                        <span>Thr <strong class="text-amber-300">${dmg.thr}</strong> • Sw <strong class="text-amber-300">${dmg.sw}</strong></span>
                    </div>
                </div>

                <!-- Secondary Characteristics & Defenses (8 cols) -->
                <div class="lg:col-span-8 bg-[#111722] border border-[#1e293b] rounded-lg p-3.5 space-y-2.5">
                    <div class="flex items-center justify-between border-b border-[#1e293b] pb-1.5">
                        <span class="text-[10px] uppercase tracking-wider text-sky-400 font-bold">Secondary Characteristics &amp; Combat Readiness</span>
                        <span class="text-[10px] ${vital.badgeClass}">${vital.label}</span>
                    </div>
                    <div class="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2">
                            <div class="text-[10px] text-slate-400">Hit Points (HP)</div>
                            <div class="text-sm font-bold ${vital.badgeClass}">${p.hp} / ${p.maxHp}</div>
                            <div class="text-[10px] text-slate-500">Death Check: ${-p.maxHp}</div>
                        </div>
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2">
                            <div class="text-[10px] text-slate-400">Fatigue (FP)</div>
                            <div class="text-sm font-bold text-sky-300">${p.fp} / ${p.maxFp}</div>
                            <div class="text-[10px] text-slate-500">${getHungerState().label}</div>
                        </div>
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2">
                            <div class="text-[10px] text-slate-400">Will / Per</div>
                            <div class="text-sm font-bold text-slate-100">${p.will} / ${p.per}</div>
                            <div class="text-[10px] text-slate-500">IQ-based</div>
                        </div>
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2">
                            <div class="text-[10px] text-slate-400">Basic Lift (BL)</div>
                            <div class="text-sm font-bold text-slate-100">${basicLift} lbs</div>
                            <div class="text-[10px] text-slate-500">Carried: ${getCarriedWeight()} lb</div>
                        </div>
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2">
                            <div class="text-[10px] text-slate-400">Basic Speed</div>
                            <div class="text-sm font-bold text-slate-100">${p.basicSpeed.toFixed(2)}</div>
                            <div class="text-[10px] text-slate-500">(DX+HT)/4</div>
                        </div>
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2">
                            <div class="text-[10px] text-slate-400">Basic Move</div>
                            <div class="text-sm font-bold text-emerald-300">${p.basicMove} yd/s</div>
                            <div class="text-[10px] text-slate-500">Enc: ${getEncumbranceLabel()}</div>
                        </div>
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2">
                            <div class="text-[10px] text-slate-400">Active Defenses</div>
                            <div class="text-sm font-bold text-amber-300">D ${p.dodge} • P ${p.parry > 0 ? `${p.parry}${p.parryUnbalanced ? 'U' : ''}` : '—'} • B ${p.block > 0 ? p.block : '—'}</div>
                            <div class="text-[10px] text-slate-500">DR ${p.dr} • Shield DB +${p.db}</div>
                        </div>
                        <div class="bg-[#0c1018] border border-[#1a2333] rounded p-2">
                            <div class="text-[10px] text-slate-400">Readied Attack</div>
                            <div class="text-sm font-bold text-amber-300">Sk ${p.weaponSkill}</div>
                            <div class="text-[10px] text-slate-400 truncate">${p.weaponName}${p.parryUnbalanced ? ' (U)' : ''}</div>
                        </div>
                    </div>
                </div>
            </div>

            <!-- Middle Row: Advantages & Disadvantages side-by-side -->
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="bg-[#111722] border border-[#1e293b] rounded-lg p-3.5 space-y-2">
                    <div class="flex items-center justify-between border-b border-[#1e293b] pb-1.5">
                        <span class="text-[10px] uppercase tracking-wider text-emerald-400 font-bold">Advantages &amp; Perks</span>
                        <span class="text-[10px] text-emerald-300 font-semibold">[+${pts.advPts} pts]</span>
                    </div>
                    <div class="space-y-2">${advantagesHtml}</div>
                </div>

                <div class="bg-[#111722] border border-[#1e293b] rounded-lg p-3.5 space-y-2">
                    <div class="flex items-center justify-between border-b border-[#1e293b] pb-1.5">
                        <span class="text-[10px] uppercase tracking-wider text-rose-400 font-bold">Disadvantages</span>
                        <span class="text-[10px] text-rose-300 font-semibold">[${pts.disPts} pts]</span>
                    </div>
                    <div class="space-y-2">${disadvantagesHtml}</div>
                </div>
            </div>

            <!-- Bottom Row: Complete GURPS 4e Skills Table -->
            <div class="bg-[#111722] border border-[#1e293b] rounded-lg p-3.5">
                <div class="flex flex-wrap items-center justify-between gap-2 border-b border-[#1e293b] pb-2 mb-2">
                    <div>
                        <span class="text-[10px] uppercase tracking-wider text-amber-400 font-bold">Skills (GURPS 4e B170)</span>
                        <span class="text-[10px] text-slate-400 ml-2">Illuminate dungeon Discoveries for CP to raise skills!</span>
                    </div>
                    <span class="text-[10px] text-slate-300 font-semibold">[${pts.skillPts} pts invested]</span>
                </div>
                <div class="overflow-x-auto">
                    <table class="w-full text-left border-collapse">
                        <thead>
                            <tr class="border-b border-[#1e293b] text-[10px] uppercase text-slate-400">
                                <th class="py-1.5 pr-2">Skill Name</th>
                                <th class="py-1.5 px-2 text-center">Type</th>
                                <th class="py-1.5 px-2 text-center">Rel.</th>
                                <th class="py-1.5 px-2 text-center">Level</th>
                                <th class="py-1.5 px-2 text-center">Next Lvl</th>
                                <th class="py-1.5 px-2 text-center">Pts</th>
                                <th class="py-1.5 pl-2 text-right">Advance</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${skillsRowsHtml}
                        </tbody>
                    </table>
                </div>
            </div>
        `;

        bodyEl.querySelectorAll('[data-raise-skill]').forEach(btn => {
            btn.addEventListener('click', () => {
                raiseSkillWithCp(btn.getAttribute('data-raise-skill'));
            });
        });
    } else if (state.characterSheetTab === 'ADVANCE') {
        const statUpgradesHtml = GURPS_STAT_UPGRADES.map(u => {
            const canAfford = p.unspentCp >= u.cost;
            return `
                <div class="bg-[#0d121b] border ${canAfford ? 'border-purple-400/40' : 'border-[#1a2232] opacity-75'} rounded p-2.5 flex items-start justify-between gap-2">
                    <div>
                        <div class="font-bold text-slate-100">${u.name} <span class="text-[10px] text-slate-500 font-normal">(${u.ref})</span></div>
                        <div class="text-[10px] text-slate-400 mt-0.5 leading-snug">${u.desc}</div>
                    </div>
                    <button type="button" data-buy-stat="${u.id}" ${canAfford ? '' : 'disabled'}
                        class="shrink-0 px-2.5 py-1.5 rounded text-[11px] font-bold ${canAfford ? 'bg-amber-500/25 hover:bg-amber-500/35 border border-amber-400/60 text-amber-200 cursor-pointer' : 'bg-[#151c28] border border-[#222d40] text-slate-500 cursor-not-allowed'}">
                        ${u.cost} CP
                    </button>
                </div>
            `;
        }).join('');

        const availableAdvs = PURCHASABLE_ADVANTAGES.filter(a => !hasAdvantage(p, a.id));
        const newAdvsHtml = availableAdvs.length === 0
            ? `<div class="italic text-slate-500 bg-[#0d121b] border border-[#1a2232] rounded p-3">All available dungeon advantages acquired!</div>`
            : availableAdvs.map(a => {
                const canAfford = p.unspentCp >= a.points;
                return `
                    <div class="bg-[#0d121b] border ${canAfford ? 'border-emerald-400/40' : 'border-[#1a2232] opacity-75'} rounded p-2.5 flex items-start justify-between gap-2">
                        <div>
                            <div class="font-bold text-emerald-300">${a.name} <span class="text-[10px] text-slate-500 font-normal">(${a.ref})</span></div>
                            <div class="text-[10px] text-slate-400 mt-0.5 leading-snug">${a.summary}</div>
                        </div>
                        <button type="button" data-buy-adv="${a.id}" ${canAfford ? '' : 'disabled'}
                            class="shrink-0 px-2.5 py-1.5 rounded text-[11px] font-bold ${canAfford ? 'bg-emerald-500/25 hover:bg-emerald-500/35 border border-emerald-400/60 text-emerald-200 cursor-pointer' : 'bg-[#151c28] border border-[#222d40] text-slate-500 cursor-not-allowed'}">
                            ${a.points} CP
                        </button>
                    </div>
                `;
            }).join('');

        const buyOffHtml = p.disadvantages.length === 0
            ? `<div class="italic text-slate-500 bg-[#0d121b] border border-[#1a2232] rounded p-3">No remaining disadvantages to buy off.</div>`
            : p.disadvantages.map(d => {
                const cost = Math.abs(d.points);
                const canAfford = p.unspentCp >= cost;
                return `
                    <div class="bg-[#0d121b] border ${canAfford ? 'border-rose-400/40' : 'border-[#1a2232] opacity-75'} rounded p-2.5 flex items-start justify-between gap-2">
                        <div>
                            <div class="font-bold text-rose-300">Buy Off: ${d.name}${d.selfControl ? ` (${d.selfControl})` : ''}</div>
                            <div class="text-[10px] text-slate-400 mt-0.5 leading-snug">${d.summary}</div>
                        </div>
                        <button type="button" data-buyoff-dis="${d.id}" ${canAfford ? '' : 'disabled'}
                            class="shrink-0 px-2.5 py-1.5 rounded text-[11px] font-bold ${canAfford ? 'bg-rose-500/25 hover:bg-rose-500/35 border border-rose-400/60 text-rose-200 cursor-pointer' : 'bg-[#151c28] border border-[#222d40] text-slate-500 cursor-not-allowed'}">
                            ${cost} CP
                        </button>
                    </div>
                `;
            }).join('');

        bodyEl.innerHTML = `
            <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div class="bg-[#111722] border border-[#1e293b] rounded-lg p-3.5 space-y-2.5">
                    <div class="text-[10px] uppercase tracking-wider text-amber-400 font-bold">Attributes &amp; Secondary Characteristics</div>
                    <div class="space-y-2">${statUpgradesHtml}</div>
                </div>
                <div class="space-y-4">
                    <div class="bg-[#111722] border border-[#1e293b] rounded-lg p-3.5 space-y-2.5">
                        <div class="text-[10px] uppercase tracking-wider text-emerald-400 font-bold">Acquire New Advantages</div>
                        <div class="space-y-2">${newAdvsHtml}</div>
                    </div>
                    <div class="bg-[#111722] border border-[#1e293b] rounded-lg p-3.5 space-y-2.5">
                        <div class="text-[10px] uppercase tracking-wider text-rose-400 font-bold">Buy Off Disadvantages (B121)</div>
                        <div class="space-y-2">${buyOffHtml}</div>
                    </div>
                </div>
            </div>
        `;

        bodyEl.querySelectorAll('[data-buy-stat]').forEach(btn => {
            btn.addEventListener('click', () => buyStatUpgradeWithCp(btn.getAttribute('data-buy-stat')));
        });
        bodyEl.querySelectorAll('[data-buy-adv]').forEach(btn => {
            btn.addEventListener('click', () => buyNewAdvantageWithCp(btn.getAttribute('data-buy-adv')));
        });
        bodyEl.querySelectorAll('[data-buyoff-dis]').forEach(btn => {
            btn.addEventListener('click', () => buyOffDisadvantageWithCp(btn.getAttribute('data-buyoff-dis')));
        });
    } else {
        // JOURNAL TAB
        const unrevealedOnLevel = state.discoveries.filter(d => !d.discovered).length;
        const totalOnLevel = state.discoveries.length;
        const levelHint = totalOnLevel === 0
            ? `Depth ${state.dungeonLevel}: No rumours on this floor`
            : `Depth ${state.dungeonLevel}: ${totalOnLevel - unrevealedOnLevel} / ${totalOnLevel} discoveries revealed`;

        const journalListHtml = p.discoveriesFound.length === 0
            ? `
                <div class="italic text-slate-400 bg-[#0d121b] border border-[#1a2232] rounded p-6 text-center leading-relaxed">
                    No discoveries revealed yet. Monsters award 0 CP — explore worked rooms, natural caverns, and stone walls with your torchlight to uncover hidden maps, books of lore, bone piles, and wildly graphic murals for +1 CP each!
                </div>
            `
            : [...p.discoveriesFound].reverse().map(d => `
                <div class="bg-[#0d121b] border border-[#1f2a3c] rounded p-3.5 space-y-1.5">
                    <div class="flex items-center justify-between">
                        <span class="font-bold text-slate-100">
                            <strong style="color:${d.color}" class="mr-1.5">${d.glyph}</strong>${d.name}
                        </span>
                        <span class="text-[10px] text-emerald-400 font-semibold">Depth ${d.depth} • (${d.col}, ${d.row}) • +${d.cpAward} CP</span>
                    </div>
                    <p class="text-[11px] text-slate-300 leading-relaxed">${d.description}</p>
                </div>
            `).join('');

        bodyEl.innerHTML = `
            <div class="bg-[#111722] border border-[#1e293b] rounded-lg p-4 space-y-3">
                <div class="flex items-center justify-between border-b border-[#1e293b] pb-2">
                    <span class="text-[10px] uppercase tracking-wider text-sky-400 font-bold">Exploration &amp; Discovery Chronicle (${p.discoveriesFound.length} Total)</span>
                    <span class="text-[11px] text-amber-300 font-semibold">${levelHint}</span>
                </div>
                <div class="space-y-2.5">${journalListHtml}</div>
            </div>
        `;
    }
}

/** Awards Character Points & logs/displays description when FOV illuminates an undiscovered feature */
function triggerDiscoveryReveal(feature) {
    if (!feature || feature.discovered) return;
    feature.discovered = true;

    state.player.unspentCp += feature.cpAward;
    state.player.totalCpEarned += feature.cpAward;
    state.player.discoveriesFound.push(feature);

    logMessage(
        `DISCOVERY [+${feature.cpAward} CP]! You reveal ${feature.name} (${feature.glyph}) at (${feature.col}, ${feature.row}): ${feature.description}`,
        'system'
    );
    updateHUD();
    showDiscoveryModal(feature);
}

/** Dynamically builds & displays a GURPS 4e Death / Game Over Modal without altering index.html */
function ensureDeathOverlayDom() {
    let overlay = document.getElementById('gurpsDeathOverlay');
    if (overlay) return overlay;

    overlay = document.createElement('div');
    overlay.id = 'gurpsDeathOverlay';
    overlay.className = 'hidden fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4';
    overlay.innerHTML = `
        <div class="max-w-md w-full bg-[#0d1117] border-2 border-rose-500/70 rounded-lg shadow-2xl p-6 text-slate-200 font-mono">
            <div class="flex items-center justify-between border-b border-rose-500/30 pb-3 mb-4">
                <div>
                    <div class="text-[10px] uppercase tracking-widest text-rose-400 font-bold">GURPS 4th Edition // Fatal Injury</div>
                    <h2 class="text-xl font-bold text-rose-400 mt-0.5">YOU HAVE FALLEN</h2>
                </div>
                <span class="text-3xl text-rose-500 font-bold">%</span>
            </div>
            <p id="deathCauseText" class="text-xs text-slate-300 leading-relaxed bg-[#141a24] border border-rose-500/30 rounded p-3 mb-4"></p>
            <div class="grid grid-cols-2 gap-2 text-xs mb-5">
                <div class="bg-[#11161f] border border-[#1e2636] rounded p-2">
                    <div class="text-[10px] text-slate-400 uppercase">Final HP</div>
                    <div id="deathFinalHp" class="text-sm font-bold text-rose-400">0 / 11</div>
                </div>
                <div class="bg-[#11161f] border border-[#1e2636] rounded p-2">
                    <div class="text-[10px] text-slate-400 uppercase">Dungeon Depth</div>
                    <div id="deathFinalDepth" class="text-sm font-bold text-amber-300">Depth 1</div>
                </div>
                <div class="bg-[#11161f] border border-[#1e2636] rounded p-2">
                    <div class="text-[10px] text-slate-400 uppercase">Discoveries &amp; CP</div>
                    <div id="deathFinalCp" class="text-sm font-bold text-purple-300">0 CP</div>
                </div>
                <div class="bg-[#11161f] border border-[#1e2636] rounded p-2">
                    <div class="text-[10px] text-slate-400 uppercase">Time / Foes Slain</div>
                    <div id="deathFinalKills" class="text-sm font-bold text-emerald-400">0s • 0 slain</div>
                </div>
            </div>
            <div class="text-[10px] text-slate-400 mb-4 leading-relaxed">
                GURPS 4e Thresholds: ≤0 HP Halved Move/Dodge &amp; HT Consciousness Rolls • -1× to -4×HP HT Death Checks • -5×HP Automatic Death.
            </div>
            <button id="btnRestartAfterDeath"
                class="w-full py-2.5 px-4 rounded bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs uppercase tracking-wider transition-colors">
                Roll New Delver [Enter / R]
            </button>
        </div>
    `;
    document.body.appendChild(overlay);

    document.getElementById('btnRestartAfterDeath').addEventListener('click', () => {
        restartNewDelver();
    });
    return overlay;
}

function showDeathModalIfDead() {
    if (!state.player.isDead || state.deathModalShown) return;
    state.deathModalShown = true;

    if (state.inventoryOpen) toggleInventoryModal(false);
    if (state.characterSheetOpen) toggleCharacterSheetModal(false);
    if (state.discoveryToastOpen) closeDiscoveryModal();
    if (state.quaffOpen) toggleQuaffModal(false);
    if (state.eatOpen) toggleEatModal(false);
    if (state.pickupOpen) togglePickupModal(false);
    if (state.minimapOpen) toggleMinimap(false);
    if (state.lookMode) toggleLookMode(false);

    const overlay = ensureDeathOverlayDom();
    document.getElementById('deathCauseText').textContent =
        state.player.deathCause || `Succumbed to fatal wounds at ${state.player.hp} HP.`;
    document.getElementById('deathFinalHp').textContent =
        `${state.player.hp} / ${state.player.maxHp} HP`;
    document.getElementById('deathFinalDepth').textContent =
        `Depth ${state.dungeonLevel}`;
    document.getElementById('deathFinalCp').textContent =
        `${state.player.discoveriesFound.length} Found (${computeCharacterPointBreakdown(state.player).grandTotal} CP Total)`;
    document.getElementById('deathFinalKills').textContent =
        `${state.elapsedSeconds}s • ${state.player.kills} slain`;

    overlay.classList.remove('hidden');
}

function hideDeathModal() {
    const overlay = document.getElementById('gurpsDeathOverlay');
    if (overlay) overlay.classList.add('hidden');
    state.deathModalShown = false;
}

function restartNewDelver() {
    hideDeathModal();
    const p = state.player;
    const freshTraits = createInitialCharacterTraits();

    p.st = 11;
    p.dx = 12;
    p.iq = 10;
    p.ht = 11;
    p.will = 10;
    p.per = 10;
    p.maxHp = 11;
    p.hp = 11;
    p.maxFp = 11;
    p.fp = 11;
    p.advantages = freshTraits.advantages;
    p.disadvantages = freshTraits.disadvantages;
    p.skills = freshTraits.skills;
    p.unspentCp = 0;
    p.totalCpEarned = 0;
    p.bonusHp = 0;
    p.bonusFp = 0;
    p.bonusMove = 0;
    p.bonusWill = 0;
    p.bonusPer = 0;
    p.discoveriesFound = [];
    p.sensedDangerUids = [];
    p.hunger = p.maxHunger;
    p.shockPenalty = 0;
    p.isStunned = false;
    p.isUnconscious = false;
    p.unconsciousTurns = 0;
    p.isDead = false;
    p.deathCause = '';
    p.highestDeathThresholdChecked = 0;
    p.kills = 0;
    p.db = 0;
    p.shieldSkill = 8;
    p.parry = 8;
    p.parryUnbalanced = false;
    p.block = 0;
    p.energy = 0;
    p.energyRate = 1.0;
    resetActorRoundDefenses(p);
    p.inventory = [];

    p.equippedWeapon = createItemInstance('broadsword');
    p.equippedArmor = createItemInstance('leather_jerkin');
    p.equippedOffhand = createItemInstance('torch');
    addItemToInventory(createItemInstance('food_ration'));
    addItemToInventory(createItemInstance('healing_draught'));

    state.dungeonLevel = 1;
    actionLogEl.innerHTML = '';
    recalculatePlayerStats();
    generateDungeon80x80();
    logMessage(`A new ${computeCharacterPointBreakdown(state.player).grandTotal}-point GURPS delver descends into Depth 1! Press [C] to view your Character Sheet.`, 'system');
    canvas.focus();
}

function generateDungeon80x80() {
    state.awaitingDoorDirection = false;
    hidePromptBanner();

    const level = dungeonGenerator.generate(state.dungeonLevel);
    state.level = level;
    state.grid = level.grid;
    state.rooms = level.rooms;
    state.caverns = level.caverns;
    state.inhabitants = level.inhabitants;
    state.discoveries = level.discoveries || [];
    for (const ent of state.inhabitants) {
        const arch = INHABITANT_ARCHETYPES.find(a => a.id === ent.typeId);
        if (arch) {
            if (ent.equippedWeaponId === undefined) ent.equippedWeaponId = arch.equippedWeaponId || null;
            if (ent.equippedShieldId === undefined) ent.equippedShieldId = arch.equippedShieldId || null;
            if (ent.shieldSkill === undefined && typeof arch.shieldSkill === 'number') {
                ent.shieldSkill = arch.shieldSkill;
            }
        }
        ent.basicSpeed = (ent.dx + ent.ht) / 4;
        ent.energy = 0;
        ent.energyRate = 1.0;
        resetActorRoundDefenses(ent);
    }
    state.stairsUp = level.stairsUp;
    state.stairsDown = level.stairsDown;

    state.player.col = level.stairsUp.col;
    state.player.row = level.stairsUp.row;
    state.player.sensedDangerUids = [];

    state.worldTime = 0;
    state.lastWholeSecondTick = 0;
    state.turn = 1;
    state.elapsedSeconds = 0;
    state.player.energy = 0;
    state.player.energyRate = 1.0;
    resetActorRoundDefenses(state.player);
    recalculatePlayerStats();
    computeFOV();
    centerCameraOnPlayer(true);
    updateHUD();

    if (state.discoveries.length > 0) {
        logMessage(
            `Rumours speak of ${state.discoveries.length} forgotten ${state.discoveries.length === 1 ? 'discovery' : 'discoveries'} hidden somewhere on Depth ${state.dungeonLevel}...`,
            'interact'
        );
    }

    if (state.minimapOpen) renderMinimap();
}

// =========================================================================
// 4. EQUIPMENT STATS, GURPS SKILLS/ADVANTAGES & INVENTORY SYSTEM
// =========================================================================

function getHungerState() {
    const h = state.player.hunger;
    if (h > 650) return { label: 'Satiated', color: 'text-emerald-400', stPenalty: 0, fpCapPenalty: 0 };
    if (h > 350) return { label: 'Peckish', color: 'text-slate-300', stPenalty: 0, fpCapPenalty: 0 };
    if (h > 120) return { label: 'Hungry', color: 'text-amber-400', stPenalty: 0, fpCapPenalty: 1 };
    return { label: 'Starving', color: 'text-rose-400 font-bold', stPenalty: 1, fpCapPenalty: 2 };
}

function tickHunger(amount = 1, wholeSecond = state.lastWholeSecondTick) {
    const p = state.player;
    // Subterranean Survival skill >= 12 occasionally conserves ration energy
    const survLvl = getSkillEffectiveLevel(p, 'survival_underground');
    if (survLvl >= 12 && wholeSecond % 5 === 0) {
        return;
    }

    const prevState = getHungerState().label;
    p.hunger = Math.max(0, p.hunger - amount);
    const nextState = getHungerState().label;

    if (prevState !== nextState) {
        logMessage(`Your stomach growls — you are now ${nextState}.`, nextState === 'Starving' ? 'warn' : 'interact');
    }
    if (p.hunger === 0 && wholeSecond % 10 === 0 && p.fp > 1) {
        p.fp = Math.max(1, p.fp - 1);
        logMessage('Starvation saps 1 FP!', 'warn');
    }
}

function computeEffectiveSkillForWeapon(weapon) {
    const mapping = resolveWeaponSkillMapping(weapon);
    const baseSkillLvl = getSkillEffectiveLevel(state.player, mapping.skillId);
    const skObj = state.player.skills.find(s => s.id === mapping.skillId);
    return {
        skillName: skObj ? skObj.name : 'Brawling',
        effectiveSkill: baseSkillLvl + mapping.qualityBonus
    };
}

function recalculatePlayerStats() {
    const p = state.player;
    const w = p.equippedWeapon;
    const a = p.equippedArmor;
    const off = p.equippedOffhand;

    p.will = p.iq + (p.bonusWill || 0);
    p.per = p.iq + (p.bonusPer || 0);

    p.basicSpeed = (p.dx + p.ht) / 4;
    const crBonus = hasAdvantage(p, 'combat_reflexes') ? 1 : 0;
    p.baseDodge = Math.floor(p.basicSpeed) + 3 + crBonus;

    p.weaponName = w ? w.name : 'Unarmed Fist';
    const wMapping = computeEffectiveSkillForWeapon(w);
    p.activeWeaponSkillName = wMapping.skillName;
    p.weaponSkill = wMapping.effectiveSkill;
    p.baseSkill = getSkillEffectiveLevel(p, 'brawling');
    p.dr = a ? a.dr : 0;

    const shield = off && off.category === 'SHIELD' ? off : null;
    p.db = shield ? (shield.db || 0) : 0;
    p.shieldSkill = getSkillEffectiveLevel(p, 'shield');

    if (off && off.category === 'LIGHT') {
        const nvBonus = hasAdvantage(p, 'night_vision_2') ? 1 : 0;
        p.lightSourceName = off.name;
        p.lightRadius = off.lightRadius + nvBonus;
    } else {
        p.lightSourceName = 'None (Dark)';
        p.lightRadius = 0;
    }

    const totalWeight = getCarriedWeight();
    const basicLift = (p.st * p.st) / 5;
    let encLevel = 0;
    if (totalWeight > basicLift * 6) encLevel = 3;
    else if (totalWeight > basicLift * 3) encLevel = 2;
    else if (totalWeight > basicLift * 2) encLevel = 1;

    const armorDodgeMod = a ? a.dodgeMod : 0;
    const armorMoveMod = a ? a.moveMod : 0;

    const effectiveBaseMove = Math.floor(p.basicSpeed) + (p.bonusMove || 0);
    let rawDodge = Math.max(3, p.baseDodge + armorDodgeMod - encLevel);
    let rawMove = Math.max(1, effectiveBaseMove + armorMoveMod - encLevel);

    const vital = getVitalCondition(p);
    if (vital.halveMoveAndDodge) {
        rawDodge = Math.max(3, Math.ceil(rawDodge / 2));
        rawMove = Math.max(1, Math.ceil(rawMove / 2));
    }

    p.dodge = rawDodge + p.db;
    p.basicMove = rawMove;

    if (w && w.canParry === false) {
        p.parry = 0;
        p.parryUnbalanced = false;
    } else if (w) {
        p.parry = 3 + Math.floor(p.weaponSkill / 2) + (w.parryMod || 0) + p.db + crBonus;
        p.parryUnbalanced = Boolean(w.unbalanced);
    } else {
        // Unarmed Brawling parry (combat.js applies -3 vs weapons automatically)
        p.parry = 3 + Math.floor(p.weaponSkill / 2) + p.db + crBonus;
        p.parryUnbalanced = false;
    }

    if (shield) {
        p.block = 3 + Math.floor(p.shieldSkill / 2) + (shield.blockMod || 0) + p.db + crBonus;
    } else {
        p.block = 0;
    }
}

function getCarriedWeight() {
    let total = 0;
    if (state.player.equippedWeapon) total += state.player.equippedWeapon.weight;
    if (state.player.equippedArmor) total += state.player.equippedArmor.weight;
    if (state.player.equippedOffhand) total += state.player.equippedOffhand.weight;
    for (const item of state.player.inventory) {
        total += item.weight * (item.qty || 1);
    }
    return Number(total.toFixed(1));
}

function getEncumbranceLabel() {
    const w = getCarriedWeight();
    const bl = (state.player.st * state.player.st) / 5;
    if (w <= bl) return 'None (0)';
    if (w <= bl * 2) return 'Light (-1)';
    if (w <= bl * 3) return 'Medium (-2)';
    return 'Heavy (-3)';
}

function formatWeaponDamage(w) {
    const stMod = Math.floor((state.player.st - 11) / 2);
    if (!w) {
        const mod = -3 + stMod;
        const modStr = mod === 0 ? '' : (mod > 0 ? `+${mod}` : `${mod}`);
        return `1d${modStr} cr`;
    }
    const totalMod = w.dmgMod + stMod;
    const modStr = totalMod === 0 ? '' : (totalMod > 0 ? `+${totalMod}` : `${totalMod}`);
    return `${w.dmgDie}d${modStr} ${w.dmgType}`;
}

function hasVisibleLivingEnemy() {
    return state.inhabitants.some(ent => {
        if (!isLivingInhabitant(ent)) return false;
        const cell = getCell(ent.col, ent.row);
        return Boolean(cell && cell.visible);
    });
}

function resolveReadyActionCost(category, itemName, verb = 'ready') {
    if (category === 'WEAPON' || category === 'SHIELD') {
        const fdSkill = getSkillEffectiveLevel(state.player, 'fast_draw');
        const check = evaluateGurpsRoll(fdSkill);
        if (check.success) {
            logMessage(`Fast-Draw SUCCESS (rolled ${check.roll} vs ${fdSkill})! You ${verb} ${itemName} instantaneously (0 energy).`, 'system');
            return 0;
        }
        logMessage(`Fast-Draw failed (rolled ${check.roll} vs ${fdSkill}) — spending a 1s Ready maneuver to ${verb} ${itemName}.`, 'interact');
        return ENERGY_PER_SECOND;
    }
    return ENERGY_PER_SECOND;
}

function pickupGroundItems(specificUid = null) {
    if (state.player.isDead || state.player.isUnconscious) return;

    const cell = getCell(state.player.col, state.player.row);
    if (!cell || !cell.items || cell.items.length === 0) {
        logMessage('There are no items on this hex to pick up.', 'warn');
        return;
    }

    if (!checkConsciousnessForActiveManeuver(state.player, 'pick up gear', logMessage, state.worldTime)) {
        if (state.pickupOpen) togglePickupModal(false);
        if (state.inventoryOpen) toggleInventoryModal(false);
        spendPlayerEnergy(ENERGY_PER_SECOND);
        return;
    }

    if (specificUid !== null) {
        const idx = cell.items.findIndex(it => it.uid === specificUid);
        if (idx === -1) return;
        const [picked] = cell.items.splice(idx, 1);
        const qtyLabel = (picked.qty || 1) > 1 ? ` (x${picked.qty})` : '';
        addItemToInventory(picked);
        logMessage(`You pick up ${picked.name}${qtyLabel} (Ready maneuver).`, 'interact');
    } else {
        const names = cell.items
            .map(it => `${it.name}${(it.qty || 1) > 1 ? ` (x${it.qty})` : ''}`)
            .join(', ');
        for (const it of cell.items) {
            addItemToInventory(it);
        }
        cell.items = [];
        logMessage(`You gather: ${names} (Ready maneuver).`, 'interact');
    }

    recalculatePlayerStats();
    spendPlayerEnergy(ENERGY_PER_SECOND);
    if (state.player.isDead || state.player.isUnconscious) {
        if (state.inventoryOpen) toggleInventoryModal(false);
        if (state.pickupOpen) togglePickupModal(false);
        return;
    }
    if (state.inventoryOpen) renderInventoryModal();
    if (state.pickupOpen) renderPickupModal();
}

function togglePickupModal(forceState = null) {
    if (state.player.isDead) return;
    const nextState = forceState !== null ? forceState : !state.pickupOpen;
    const overlay = document.getElementById('pickupOverlay');

    if (nextState) {
        const cell = getCell(state.player.col, state.player.row);
        const groundItems = cell && cell.items ? cell.items : [];
        if (groundItems.length === 0) {
            logMessage('There are no items on this hex to pick up.', 'warn');
            return;
        }
        if (state.minimapOpen) toggleMinimap(false);
        if (state.inventoryOpen) toggleInventoryModal(false);
        if (state.characterSheetOpen) toggleCharacterSheetModal(false);
        if (state.quaffOpen) toggleQuaffModal(false);
        if (state.lookMode) toggleLookMode(false);
        state.pickupOpen = true;
        overlay.classList.remove('hidden');
        renderPickupModal();
    } else {
        state.pickupOpen = false;
        overlay.classList.add('hidden');
        canvas.focus();
    }
}

function renderPickupModal() {
    const cell = getCell(state.player.col, state.player.row);
    const groundItems = cell && cell.items ? cell.items : [];
    const listEl = document.getElementById('pickupItemList');

    if (groundItems.length === 0) {
        togglePickupModal(false);
        return;
    }

    document.getElementById('pickupWeightInfo').textContent =
        `Carried: ${getCarriedWeight()} lbs • Enc: ${getEncumbranceLabel()}`;

    listEl.innerHTML = groundItems.map((it, idx) => {
        const letter = String.fromCharCode(97 + idx);
        const statTag = it.category === 'WEAPON'
            ? formatWeaponDamage(it)
            : (it.category === 'ARMOR'
                ? `DR ${it.dr}`
                : (it.category === 'SHIELD'
                    ? `DB +${it.db}`
                    : (it.category === 'LIGHT' ? `${it.lightRadius} yd` : it.category)));
        return `
            <button data-pickup-uid="${it.uid}"
                class="w-full text-left flex items-center justify-between px-3 py-2 rounded bg-[#141a24] hover:bg-lime-500/20 border border-[#263144] hover:border-lime-400 text-slate-200 transition-colors">
                <div class="truncate pr-2">
                    <span class="inline-block w-5 text-lime-400 font-bold">[${letter}]</span>
                    <strong style="color:${it.color}" class="mr-1.5">${it.glyph}</strong>
                    <span class="font-semibold">${it.name}</span>
                    <div class="text-[10px] text-slate-400 pl-6 truncate">${it.desc}</div>
                </div>
                <span class="shrink-0 px-2 py-0.5 rounded bg-lime-500/15 border border-lime-500/30 text-lime-300 font-semibold text-[10px]">
                    ${statTag} • ${it.weight} lb
                </span>
            </button>
        `;
    }).join('');

    document.querySelectorAll('[data-pickup-uid]').forEach(btn => {
        btn.addEventListener('click', () => {
            const uid = Number(btn.getAttribute('data-pickup-uid'));
            pickupGroundItems(uid);
        });
    });
}

function equipItemFromBackpack(uid, { spendEnergy = true } = {}) {
    if (state.player.isDead) return;
    const idx = state.player.inventory.findIndex(it => it.uid === uid);
    if (idx === -1) return;
    const item = state.player.inventory[idx];

    if (spendEnergy) {
        const verb = (item.category === 'FOOD' || item.category === 'CONSUMABLE') ? `use ${item.name}` : `ready ${item.name}`;
        if (!checkConsciousnessForActiveManeuver(state.player, verb, logMessage, state.worldTime)) {
            if (state.inventoryOpen) toggleInventoryModal(false);
            spendPlayerEnergy(ENERGY_PER_SECOND);
            return;
        }
    }

    let actionCost = 0;

    if (item.category === 'WEAPON') {
        state.player.inventory.splice(idx, 1);
        if (state.player.equippedWeapon) {
            addItemToInventory(state.player.equippedWeapon);
        }
        state.player.equippedWeapon = item;
        recalculatePlayerStats();
        logMessage(`You ready ${item.name} (${formatWeaponDamage(item)}, ${state.player.activeWeaponSkillName} ${state.player.weaponSkill}).`, 'interact');
        if (spendEnergy) actionCost = resolveReadyActionCost(item.category, item.name, 'ready');
    } else if (item.category === 'ARMOR') {
        state.player.inventory.splice(idx, 1);
        if (state.player.equippedArmor) {
            addItemToInventory(state.player.equippedArmor);
        }
        state.player.equippedArmor = item;
        logMessage(`You don ${item.name} (DR ${item.dr}).`, 'interact');
        if (spendEnergy) actionCost = resolveReadyActionCost(item.category, item.name, 'don');
    } else if (item.category === 'LIGHT') {
        state.player.inventory.splice(idx, 1);
        const prevOff = state.player.equippedOffhand;
        if (prevOff) {
            addItemToInventory(prevOff);
        }
        state.player.equippedOffhand = item;
        recalculatePlayerStats();
        const swapNote = prevOff && prevOff.category === 'SHIELD' ? ` (unstrapped ${prevOff.name})` : '';
        logMessage(`You hold ${item.name} in your off-hand (${state.player.lightRadius}-yard radius)${swapNote}.`, 'interact');
        if (spendEnergy) actionCost = resolveReadyActionCost(item.category, item.name, 'ready');
    } else if (item.category === 'SHIELD') {
        state.player.inventory.splice(idx, 1);
        const prevOff = state.player.equippedOffhand;
        if (prevOff) {
            addItemToInventory(prevOff);
        }
        state.player.equippedOffhand = item;
        recalculatePlayerStats();
        const lightWarn = prevOff && prevOff.category === 'LIGHT'
            ? ` (stowed ${prevOff.name} — light radius is now ${state.player.lightRadius} yd!)`
            : '';
        logMessage(
            `You strap ${item.name} to your off-hand (DB +${item.db}, Block ${state.player.block}, Dodge ${state.player.dodge}, Parry ${state.player.parry})${lightWarn}.`,
            'interact'
        );
        if (spendEnergy) actionCost = resolveReadyActionCost(item.category, item.name, 'strap');
    } else if (item.category === 'FOOD') {
        if ((item.qty || 1) > 1) {
            item.qty -= 1;
        } else {
            state.player.inventory.splice(idx, 1);
            state.selectedItemUid = null;
        }
        state.player.hunger = Math.min(state.player.maxHunger, state.player.hunger + (item.nutrition || 400));
        if (item.healFp) {
            state.player.fp = Math.min(state.player.maxFp, state.player.fp + item.healFp);
        }
        logMessage(`You eat ${item.name}. You feel ${getHungerState().label.toLowerCase()}!`, 'system');
        if (spendEnergy) actionCost = ENERGY_PER_SECOND;
    } else if (item.category === 'CONSUMABLE') {
        if ((item.qty || 1) > 1) {
            item.qty -= 1;
        } else {
            state.player.inventory.splice(idx, 1);
            state.selectedItemUid = null;
        }
        if (item.healHp) {
            const firstAidBonus = getSkillEffectiveLevel(state.player, 'first_aid') >= 12 ? 1 : 0;
            const before = state.player.hp;
            state.player.hp = Math.min(state.player.maxHp, state.player.hp + item.healHp + firstAidBonus);
            const currentNegMult = state.player.hp < 0
                ? Math.floor(Math.abs(state.player.hp) / state.player.maxHp)
                : 0;
            state.player.highestDeathThresholdChecked = Math.min(
                state.player.highestDeathThresholdChecked,
                currentNegMult
            );
            logMessage(`You drink ${item.name} and recover ${state.player.hp - before} HP (${state.player.hp}/${state.player.maxHp} HP)!`, 'system');
        }
        if (item.healFp) {
            const before = state.player.fp;
            state.player.fp = Math.min(state.player.maxFp, state.player.fp + item.healFp);
            logMessage(`You drink ${item.name} and recover ${state.player.fp - before} FP!`, 'system');
        }
        if (spendEnergy) actionCost = ENERGY_PER_SECOND;
    }

    recalculatePlayerStats();
    computeFOV();
    updateHUD();
    if (actionCost > 0) {
        spendPlayerEnergy(actionCost);
    }
    if (state.player.isDead || state.player.isUnconscious) {
        if (state.inventoryOpen) toggleInventoryModal(false);
        return;
    }
    if (state.inventoryOpen) renderInventoryModal();
}

function unequipSlot(slot) {
    if (state.player.isDead) return;
    const p = state.player;
    const targetItem = slot === 'WEAPON'
        ? p.equippedWeapon
        : (slot === 'ARMOR' ? p.equippedArmor : (slot === 'OFFHAND' ? p.equippedOffhand : null));
    if (!targetItem) return;

    if (!checkConsciousnessForActiveManeuver(p, `stow ${targetItem.name}`, logMessage, state.worldTime)) {
        if (state.inventoryOpen) toggleInventoryModal(false);
        spendPlayerEnergy(ENERGY_PER_SECOND);
        return;
    }

    let actionCost = ENERGY_PER_SECOND;
    if (slot === 'WEAPON' && p.equippedWeapon) {
        logMessage(`You sheathe ${p.equippedWeapon.name}.`, 'normal');
        p.inventory.push(p.equippedWeapon);
        p.equippedWeapon = null;
        actionCost = resolveReadyActionCost('WEAPON', targetItem.name, 'sheathe');
    } else if (slot === 'ARMOR' && p.equippedArmor) {
        logMessage(`You remove ${p.equippedArmor.name}.`, 'normal');
        p.inventory.push(p.equippedArmor);
        p.equippedArmor = null;
        actionCost = ENERGY_PER_SECOND;
    } else if (slot === 'OFFHAND' && p.equippedOffhand) {
        if (p.equippedOffhand.category === 'SHIELD') {
            logMessage(`You unstrap ${p.equippedOffhand.name} (DB +${p.equippedOffhand.db} removed).`, 'normal');
            actionCost = resolveReadyActionCost('SHIELD', targetItem.name, 'unstrap');
        } else {
            logMessage(`You stow ${p.equippedOffhand.name}. Darkness closes in (0-yard radius)!`, 'warn');
            actionCost = ENERGY_PER_SECOND;
        }
        p.inventory.push(p.equippedOffhand);
        p.equippedOffhand = null;
    }
    recalculatePlayerStats();
    computeFOV();
    updateHUD();
    if (actionCost > 0) {
        spendPlayerEnergy(actionCost);
    }
    if (state.player.isDead || state.player.isUnconscious) {
        if (state.inventoryOpen) toggleInventoryModal(false);
        return;
    }
    if (state.inventoryOpen) renderInventoryModal();
}

function dropItemFromBackpack(uid) {
    if (state.player.isDead) return;
    const idx = state.player.inventory.findIndex(it => it.uid === uid);
    if (idx === -1) return;
    const item = state.player.inventory[idx];
    let dropped;
    if ((item.qty || 1) > 1) {
        item.qty -= 1;
        dropped = createItemInstance(item.templateId, 1);
    } else {
        [dropped] = state.player.inventory.splice(idx, 1);
        if (state.selectedItemUid === uid) {
            state.selectedItemUid = null;
        }
    }
    const cell = getCell(state.player.col, state.player.row);
    if (cell) addItemToList(cell.items, dropped);

    logMessage(`You drop ${dropped.name} onto the floor.`, 'normal');
    recalculatePlayerStats();
    updateHUD();
    if (state.inventoryOpen) renderInventoryModal();
}

function toggleInventoryModal(forceState = null) {
    if (state.player.isDead && forceState !== false) return;
    state.inventoryOpen = forceState !== null ? forceState : !state.inventoryOpen;
    const overlay = document.getElementById('inventoryOverlay');
    if (state.inventoryOpen) {
        if (state.minimapOpen) toggleMinimap(false);
        if (state.characterSheetOpen) toggleCharacterSheetModal(false);
        if (state.quaffOpen) toggleQuaffModal(false);
        if (state.eatOpen) toggleEatModal(false);
        if (state.pickupOpen) togglePickupModal(false);
        if (state.lookMode) toggleLookMode(false);
        overlay.classList.remove('hidden');
        renderInventoryModal();
    } else {
        overlay.classList.add('hidden');
        canvas.focus();
    }
}

function getPotionsInInventory() {
    return state.player.inventory.filter(it => it.category === 'CONSUMABLE');
}

function getFoodInInventory() {
    return state.player.inventory.filter(it => it.category === 'FOOD');
}

function toggleEatModal(forceState = null) {
    if (state.player.isDead && forceState !== false) return;
    const nextState = forceState !== null ? forceState : !state.eatOpen;
    const overlay = document.getElementById('eatOverlay');

    if (nextState) {
        const foods = getFoodInInventory();
        if (foods.length === 0) {
            logMessage('You have no food rations in your pack to eat.', 'warn');
            return;
        }
        if (state.minimapOpen) toggleMinimap(false);
        if (state.inventoryOpen) toggleInventoryModal(false);
        if (state.characterSheetOpen) toggleCharacterSheetModal(false);
        if (state.quaffOpen) toggleQuaffModal(false);
        if (state.pickupOpen) togglePickupModal(false);
        if (state.lookMode) toggleLookMode(false);
        state.eatOpen = true;
        overlay.classList.remove('hidden');
        renderEatModal();
    } else {
        state.eatOpen = false;
        overlay.classList.add('hidden');
        canvas.focus();
    }
}

function renderEatModal() {
    const foods = getFoodInInventory();
    const listEl = document.getElementById('eatFoodList');
    const hs = getHungerState();
    const pct = Math.round((state.player.hunger / state.player.maxHunger) * 100);
    document.getElementById('eatHungerStat').textContent = `${hs.label} (${pct}%)`;

    if (foods.length === 0) {
        toggleEatModal(false);
        return;
    }

    listEl.innerHTML = foods.map((food, idx) => {
        const letter = String.fromCharCode(97 + idx);
        return `
            <button data-eat-uid="${food.uid}"
                class="w-full text-left flex items-center justify-between px-3 py-2 rounded bg-[#141a24] hover:bg-amber-500/20 border border-[#263144] hover:border-amber-400 text-slate-200 transition-colors">
                <div class="truncate pr-2">
                    <span class="inline-block w-5 text-amber-400 font-bold">[${letter}]</span>
                    <strong style="color:${food.color}" class="mr-1.5">${food.glyph}</strong>
                    <span class="font-semibold">${food.name}</span>
                    <div class="text-[10px] text-slate-400 pl-6 truncate">${food.desc}</div>
                </div>
                <span class="shrink-0 px-2 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold text-[10px]">
                    +${Math.round((food.nutrition / state.player.maxHunger) * 100)}% Food
                </span>
            </button>
        `;
    }).join('');

    document.querySelectorAll('[data-eat-uid]').forEach(btn => {
        btn.addEventListener('click', () => {
            const uid = Number(btn.getAttribute('data-eat-uid'));
            eatFoodByUid(uid);
        });
    });
}

function eatFoodByUid(uid) {
    if (state.player.isDead) return;
    const item = state.player.inventory.find(it => it.uid === uid && it.category === 'FOOD');
    if (!item) return;

    toggleEatModal(false);
    if (!checkConsciousnessForActiveManeuver(state.player, 'eat rations', logMessage, state.worldTime)) {
        spendPlayerEnergy(ENERGY_PER_SECOND);
        return;
    }
    equipItemFromBackpack(uid, { spendEnergy: false });
    spendPlayerEnergy(ENERGY_PER_SECOND);
}

function toggleQuaffModal(forceState = null) {
    if (state.player.isDead && forceState !== false) return;
    const nextState = forceState !== null ? forceState : !state.quaffOpen;
    const overlay = document.getElementById('quaffOverlay');

    if (nextState) {
        const potions = getPotionsInInventory();
        if (potions.length === 0) {
            logMessage('You have no potions in your pack to quaff.', 'warn');
            return;
        }
        if (state.minimapOpen) toggleMinimap(false);
        if (state.inventoryOpen) toggleInventoryModal(false);
        if (state.characterSheetOpen) toggleCharacterSheetModal(false);
        if (state.eatOpen) toggleEatModal(false);
        if (state.pickupOpen) togglePickupModal(false);
        if (state.lookMode) toggleLookMode(false);
        state.quaffOpen = true;
        overlay.classList.remove('hidden');
        renderQuaffModal();
    } else {
        state.quaffOpen = false;
        overlay.classList.add('hidden');
        canvas.focus();
    }
}

function renderQuaffModal() {
    const potions = getPotionsInInventory();
    const listEl = document.getElementById('quaffPotionList');
    document.getElementById('quaffHpStat').textContent = `${state.player.hp}/${state.player.maxHp}`;
    document.getElementById('quaffFpStat').textContent = `${state.player.fp}/${state.player.maxFp}`;

    if (potions.length === 0) {
        toggleQuaffModal(false);
        return;
    }

    listEl.innerHTML = potions.map((pot, idx) => {
        const letter = String.fromCharCode(97 + idx);
        const qtyBadge = (pot.qty || 1) > 1 ? ` <span class="text-amber-300 font-bold">(x${pot.qty})</span>` : '';
        const effectTag = pot.healHp ? `+${pot.healHp} HP` : (pot.healFp ? `+${pot.healFp} FP` : 'Effect');
        return `
            <button data-quaff-uid="${pot.uid}"
                class="w-full text-left flex items-center justify-between px-3 py-2 rounded bg-[#141a24] hover:bg-emerald-500/20 border border-[#263144] hover:border-emerald-400 text-slate-200 transition-colors">
                <div class="truncate pr-2">
                    <span class="inline-block w-5 text-emerald-400 font-bold">[${letter}]</span>
                    <strong style="color:${pot.color}" class="mr-1.5">${pot.glyph}</strong>
                    <span class="font-semibold">${pot.name}${qtyBadge}</span>
                    <div class="text-[10px] text-slate-400 pl-6 truncate">${pot.desc}</div>
                </div>
                <span class="shrink-0 px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold text-[10px]">
                    ${effectTag}
                </span>
            </button>
        `;
    }).join('');

    document.querySelectorAll('[data-quaff-uid]').forEach(btn => {
        btn.addEventListener('click', () => {
            const uid = Number(btn.getAttribute('data-quaff-uid'));
            quaffPotionByUid(uid);
        });
    });
}

function quaffPotionByUid(uid) {
    if (state.player.isDead) return;
    const item = state.player.inventory.find(it => it.uid === uid && it.category === 'CONSUMABLE');
    if (!item) return;

    toggleQuaffModal(false);
    if (!checkConsciousnessForActiveManeuver(state.player, `quaff ${item.name}`, logMessage, state.worldTime)) {
        spendPlayerEnergy(ENERGY_PER_SECOND);
        return;
    }
    equipItemFromBackpack(uid, { spendEnergy: false });
    spendPlayerEnergy(ENERGY_PER_SECOND);
}

function renderInventoryModal() {
    const p = state.player;
    const w = p.equippedWeapon;
    const a = p.equippedArmor;
    const off = p.equippedOffhand;

    document.getElementById('invEncumbrance').textContent =
        `Weight: ${getCarriedWeight()} lbs • Encumbrance: ${getEncumbranceLabel()}`;

    document.getElementById('bodyTotalDr').textContent =
        `DR ${p.dr} • DB +${p.db} • D${p.dodge}/P${p.parry}${p.parryUnbalanced ? 'U' : ''}/B${p.block > 0 ? p.block : '—'}`;
    document.getElementById('eqHeadName').textContent = 'Bare (DR 0)';
    document.getElementById('eqArmsName').textContent = 'Unarmored (DR 0)';
    document.getElementById('eqLegsName').textContent = 'Cloth Hose (DR 0)';
    document.getElementById('eqFeetName').textContent = 'Leather Boots (DR 1*)';

    const offhandCard = document.getElementById('slotOffhandCard');
    if (offhandCard) {
        const labelEl = offhandCard.firstElementChild;
        if (off && off.category === 'SHIELD') {
            if (labelEl) labelEl.textContent = 'Left Hand (Shield)';
            offhandCard.title = 'Click to unstrap shield';
        } else if (off && off.category === 'LIGHT') {
            if (labelEl) labelEl.textContent = 'Left Hand (Light)';
            offhandCard.title = 'Click to stow light source';
        } else {
            if (labelEl) labelEl.textContent = 'Left Hand (Off-Hand)';
            offhandCard.title = 'Empty off-hand slot';
        }
    }
    document.getElementById('eqOffhandName').textContent = off
        ? (off.category === 'SHIELD'
            ? `${off.name} (DB +${off.db}, Blk ${p.block})`
            : `${off.name} (${p.lightRadius} yd)`)
        : 'Empty (0 yd)';

    document.getElementById('eqWeaponName').textContent = w ? w.name : 'Unarmed';
    document.getElementById('eqWeaponStats').textContent = w
        ? `${formatWeaponDamage(w)} • ${p.activeWeaponSkillName} ${p.weaponSkill} • P ${p.parry}${p.parryUnbalanced ? 'U' : ''} • Rch ${w.reach}`
        : `${formatWeaponDamage(null)} • Brawling ${p.weaponSkill} • P ${p.parry}`;

    document.getElementById('eqArmorName').textContent = a ? a.name : 'Unarmored';
    document.getElementById('eqArmorStats').textContent = a
        ? `DR ${a.dr} • Dodge ${p.dodge} • ${a.weight} lb`
        : `DR 0 • Dodge ${p.dodge} • 0 lb`;

    const svgTorso = document.getElementById('svgTorsoArmor');
    if (svgTorso) {
        svgTorso.setAttribute('fill', a ? 'rgba(56, 189, 248, 0.25)' : 'rgba(30, 41, 59, 0.2)');
        svgTorso.setAttribute('stroke', a ? '#38bdf8' : '#475569');
    }
    const svgWeapon = document.getElementById('svgWeaponGraphic');
    if (svgWeapon) {
        svgWeapon.style.opacity = w ? '1' : '0.2';
    }
    const svgOffhand = document.getElementById('svgOffhandGraphic');
    if (svgOffhand) {
        svgOffhand.style.opacity = off ? '1' : '0.15';
        const circle = svgOffhand.querySelector('circle');
        if (circle) {
            if (off && off.category === 'SHIELD') {
                circle.setAttribute('fill', 'rgba(56, 189, 248, 0.35)');
                circle.setAttribute('stroke', '#38bdf8');
            } else {
                circle.setAttribute('fill', 'rgba(245, 158, 11, 0.35)');
                circle.setAttribute('stroke', '#f59e0b');
            }
        }
    }

    const currentCell = getCell(p.col, p.row);
    const groundItems = currentCell ? currentCell.items : [];
    const groundListEl = document.getElementById('groundItemsList');

    if (groundItems.length === 0) {
        groundListEl.innerHTML = `<div class="italic text-slate-500">Nothing lying on this hex.</div>`;
    } else {
        groundListEl.innerHTML = groundItems.map(it => {
            const selected = state.selectedItemUid === it.uid && state.selectedItemSource === 'GROUND';
            return `
                <button data-select-uid="${it.uid}" data-select-src="GROUND"
                    class="w-full text-left flex items-center justify-between px-2 py-1.5 rounded border ${selected ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-[#0c0f14] border-[#1d2432] hover:border-slate-500 text-slate-200'}">
                    <span class="truncate"><strong style="color:${it.color}" class="mr-1.5">${it.glyph}</strong>${it.name}</span>
                    <span class="text-[10px] text-slate-400 shrink-0 ml-1">${it.weight} lb</span>
                </button>
            `;
        }).join('');
    }

    document.getElementById('invCountBadge').textContent = `${p.inventory.length} items`;
    const bpListEl = document.getElementById('backpackItemsList');

    if (p.inventory.length === 0) {
        bpListEl.innerHTML = `<div class="italic text-slate-500 py-4 text-center">Your backpack is empty.</div>`;
    } else {
        bpListEl.innerHTML = p.inventory.map(it => {
            const selected = state.selectedItemUid === it.uid && state.selectedItemSource === 'INVENTORY';
            const qty = it.qty || 1;
            const qtyBadge = qty > 1 ? ` <span class="text-amber-300 font-bold">(x${qty})</span>` : '';
            const totalItemWeight = Number((it.weight * qty).toFixed(1));
            const tag = it.category === 'WEAPON'
                ? formatWeaponDamage(it)
                : (it.category === 'ARMOR'
                    ? `DR ${it.dr}`
                    : (it.category === 'SHIELD'
                        ? `DB +${it.db}`
                        : (it.category === 'LIGHT' ? `${it.lightRadius} yd` : it.category)));
            return `
                <button data-select-uid="${it.uid}" data-select-src="INVENTORY"
                    class="w-full text-left flex items-center justify-between px-2.5 py-2 rounded border ${selected ? 'bg-amber-500/20 border-amber-400 text-amber-200' : 'bg-[#0c0f14] border-[#1d2432] hover:border-slate-500 text-slate-200'}">
                    <div class="truncate">
                        <strong style="color:${it.color}" class="mr-1.5">${it.glyph}</strong>
                        <span class="font-medium">${it.name}${qtyBadge}</span>
                    </div>
                    <span class="text-[10px] text-slate-400 shrink-0 ml-2">${tag} • ${totalItemWeight} lb</span>
                </button>
            `;
        }).join('');
    }

    document.getElementById('slotOffhandCard').onclick = () => {
        if (state.player.equippedOffhand) unequipSlot('OFFHAND');
    };
    document.getElementById('slotWeaponCard').onclick = () => {
        if (state.player.equippedWeapon) unequipSlot('WEAPON');
    };
    document.getElementById('slotTorsoCard').onclick = () => {
        if (state.player.equippedArmor) unequipSlot('ARMOR');
    };

    document.querySelectorAll('[data-select-uid]').forEach(btn => {
        btn.addEventListener('click', () => {
            state.selectedItemUid = Number(btn.getAttribute('data-select-uid'));
            state.selectedItemSource = btn.getAttribute('data-select-src');
            renderInventoryModal();
        });
    });

    renderItemComparisonPane();
}

function formatDeltaBadge(diff, unit = '', higherIsBetter = true) {
    if (diff === 0) return `<span class="text-slate-500">(0${unit})</span>`;
    const good = higherIsBetter ? diff > 0 : diff < 0;
    const sign = diff > 0 ? `+${diff}` : `${diff}`;
    return `<span class="${good ? 'text-emerald-400 font-bold' : 'text-rose-400 font-bold'}">(${sign}${unit})</span>`;
}

function renderItemComparisonPane() {
    const pane = document.getElementById('itemComparisonPane');
    const actionsEl = document.getElementById('itemActionButtons');
    const currentCell = getCell(state.player.col, state.player.row);
    const groundItems = currentCell ? currentCell.items : [];

    let item = null;
    if (state.selectedItemSource === 'INVENTORY') {
        item = state.player.inventory.find(it => it.uid === state.selectedItemUid) || null;
    } else if (state.selectedItemSource === 'GROUND') {
        item = groundItems.find(it => it.uid === state.selectedItemUid) || null;
    }

    if (!item) {
        pane.innerHTML = `
            <div class="text-[10px] uppercase tracking-wider text-sky-400 font-bold">Inspect &amp; Compare</div>
            <div class="text-slate-400 italic py-6 text-center">
                Select any item from your backpack or the ground to inspect its GURPS stats and compare it against your equipped gear.
            </div>
        `;
        actionsEl.innerHTML = '';
        return;
    }

    let comparisonHtml = '';
    if (item.category === 'WEAPON') {
        const eq = state.player.equippedWeapon;
        const stMod = Math.floor((state.player.st - 11) / 2);
        const eqAvg = eq ? (eq.dmgDie * 3.5 + eq.dmgMod + stMod) : (3.5 - 3 + stMod);
        const newAvg = item.dmgDie * 3.5 + item.dmgMod + stMod;
        const avgDiff = Number((newAvg - eqAvg).toFixed(1));
        const candidateSkillInfo = computeEffectiveSkillForWeapon(item);
        const newEffSkill = candidateSkillInfo.effectiveSkill;
        const skillDiff = newEffSkill - state.player.weaponSkill;
        const crBonus = hasAdvantage(state.player, 'combat_reflexes') ? 1 : 0;
        const candParry = item.canParry === false
            ? 0
            : 3 + Math.floor(newEffSkill / 2) + (item.parryMod || 0) + state.player.db + crBonus;
        const parryDiff = candParry - state.player.parry;
        const weightDiff = Number((item.weight - (eq ? eq.weight : 0)).toFixed(1));

        comparisonHtml = `
            <div class="bg-[#0c0f14] border border-[#1d2432] rounded p-2 space-y-1.5">
                <div class="text-[10px] uppercase tracking-wider text-amber-400 font-semibold">Comparison vs. ${eq ? eq.name : 'Unarmed'}</div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Governing Skill:</span>
                    <span class="text-sky-300 font-semibold">${candidateSkillInfo.skillName}</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Damage:</span>
                    <span><strong>${formatWeaponDamage(item)}</strong> vs ${formatWeaponDamage(eq)} ${formatDeltaBadge(avgDiff, ' avg')}</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Eff. Skill:</span>
                    <span><strong>${newEffSkill}</strong> vs ${state.player.weaponSkill} ${formatDeltaBadge(skillDiff)}</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Parry:</span>
                    <span><strong>${candParry}${item.unbalanced ? 'U' : ''}</strong> vs ${state.player.parry}${state.player.parryUnbalanced ? 'U' : ''} ${formatDeltaBadge(parryDiff)}</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Reach:</span>
                    <span><strong>${item.reach} yd</strong> (equipped: ${eq ? eq.reach : 'C'})</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Weight:</span>
                    <span><strong>${item.weight} lbs</strong> vs ${eq ? eq.weight : 0} lbs ${formatDeltaBadge(weightDiff, ' lb', false)}</span>
                </div>
            </div>
        `;
    } else if (item.category === 'ARMOR') {
        const eq = state.player.equippedArmor;
        const eqDr = eq ? eq.dr : 0;
        const drDiff = item.dr - eqDr;
        const eqDodgeMod = eq ? eq.dodgeMod : 0;
        const dodgeDiff = item.dodgeMod - eqDodgeMod;
        const eqMoveMod = eq ? eq.moveMod : 0;
        const moveDiff = item.moveMod - eqMoveMod;
        const weightDiff = Number((item.weight - (eq ? eq.weight : 0)).toFixed(1));

        comparisonHtml = `
            <div class="bg-[#0c0f14] border border-[#1d2432] rounded p-2 space-y-1.5">
                <div class="text-[10px] uppercase tracking-wider text-sky-400 font-semibold">Comparison vs. ${eq ? eq.name : 'Unarmored'}</div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Damage Resist (DR):</span>
                    <span><strong>DR ${item.dr}</strong> vs DR ${eqDr} ${formatDeltaBadge(drDiff)}</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Armor Dodge Mod:</span>
                    <span><strong>${item.dodgeMod}</strong> vs ${eqDodgeMod} ${formatDeltaBadge(dodgeDiff)}</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Armor Move Mod:</span>
                    <span><strong>${item.moveMod}</strong> vs ${eqMoveMod} ${formatDeltaBadge(moveDiff)}</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Weight:</span>
                    <span><strong>${item.weight} lbs</strong> vs ${eq ? eq.weight : 0} lbs ${formatDeltaBadge(weightDiff, ' lb', false)}</span>
                </div>
            </div>
        `;
    } else if (item.category === 'SHIELD') {
        const eq = state.player.equippedOffhand;
        const crBonus = hasAdvantage(state.player, 'combat_reflexes') ? 1 : 0;
        const eqDb = (eq && eq.category === 'SHIELD') ? (eq.db || 0) : 0;
        const dbDiff = (item.db || 0) - eqDb;
        const shieldSkill = getSkillEffectiveLevel(state.player, item.skillId || 'shield');
        const candBlock = 3 + Math.floor(shieldSkill / 2) + (item.blockMod || 0) + (item.db || 0) + crBonus;
        const eqBlock = state.player.block || 0;
        const blockDiff = candBlock - eqBlock;
        const eqRad = (eq && eq.category === 'LIGHT') ? state.player.lightRadius : 0;
        const radDiff = 0 - eqRad;
        const weightDiff = Number((item.weight - (eq ? eq.weight : 0)).toFixed(1));
        comparisonHtml = `
            <div class="bg-[#0c0f14] border border-[#1d2432] rounded p-2 space-y-1.5">
                <div class="text-[10px] uppercase tracking-wider text-sky-400 font-semibold">Off-Hand Shield vs. ${eq ? eq.name : 'Empty Hand'}</div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Governing Skill:</span>
                    <span class="text-sky-300 font-semibold">Shield (${shieldSkill})</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Defense Bonus (DB):</span>
                    <span><strong>+${item.db}</strong> vs +${eqDb} ${formatDeltaBadge(dbDiff)}</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Active Block:</span>
                    <span><strong>${candBlock}</strong> vs ${eqBlock > 0 ? eqBlock : '—'} ${formatDeltaBadge(blockDiff)}</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Light Radius:</span>
                    <span><strong>0 yd</strong> vs ${eqRad} yd ${formatDeltaBadge(radDiff, ' yd')}</span>
                </div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Weight:</span>
                    <span><strong>${item.weight} lbs</strong> vs ${eq ? eq.weight : 0} lbs ${formatDeltaBadge(weightDiff, ' lb', false)}</span>
                </div>
            </div>
        `;
    } else if (item.category === 'LIGHT') {
        const eq = state.player.equippedOffhand;
        const nvBonus = hasAdvantage(state.player, 'night_vision_2') ? 1 : 0;
        const eqRad = (eq && eq.category === 'LIGHT') ? (eq.lightRadius + nvBonus) : 0;
        const candRad = item.lightRadius + nvBonus;
        const radDiff = candRad - eqRad;
        const eqDb = (eq && eq.category === 'SHIELD') ? (eq.db || 0) : 0;
        const dbRowHtml = eqDb > 0
            ? `<div class="flex justify-between">
                    <span class="text-slate-400">Defense Bonus (DB):</span>
                    <span><strong>+0</strong> vs +${eqDb} ${formatDeltaBadge(-eqDb)}</span>
                </div>`
            : '';
        comparisonHtml = `
            <div class="bg-[#0c0f14] border border-[#1d2432] rounded p-2 space-y-1.5">
                <div class="text-[10px] uppercase tracking-wider text-amber-400 font-semibold">Off-Hand Light vs. ${eq ? eq.name : 'Empty Hand'}</div>
                <div class="flex justify-between">
                    <span class="text-slate-400">Light Radius:</span>
                    <span><strong>${candRad} yd</strong> vs ${eqRad} yd ${formatDeltaBadge(radDiff, ' yd')}</span>
                </div>
                ${dbRowHtml}
                <div class="flex justify-between">
                    <span class="text-slate-400">Weight:</span>
                    <span><strong>${item.weight} lbs</strong></span>
                </div>
            </div>
        `;
    } else {
        comparisonHtml = `
            <div class="bg-[#0c0f14] border border-[#1d2432] rounded p-2 text-slate-300">
                <div class="text-[10px] uppercase tracking-wider text-emerald-400 font-semibold mb-1">Item Properties</div>
                <div>Category: <strong>${item.category}</strong> • Weight: <strong>${item.weight} lbs</strong></div>
            </div>
        `;
    }

    pane.innerHTML = `
        <div class="text-[10px] uppercase tracking-wider text-sky-400 font-bold">Inspect &amp; Compare</div>
        <div class="border-b border-[#1f2633] pb-2">
            <div class="text-sm font-bold text-slate-100">
                <span style="color:${item.color}" class="mr-1.5">${item.glyph}</span>${item.name}
            </div>
            <p class="text-[11px] text-slate-400 mt-1 leading-relaxed">${item.desc}</p>
        </div>
        ${comparisonHtml}
    `;

    if (state.selectedItemSource === 'GROUND') {
        actionsEl.innerHTML = `
            <button id="btnModalPickup" class="flex-1 py-1.5 px-3 rounded bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/50 text-emerald-300 font-semibold">
                Pick Up into Pack
            </button>
        `;
        document.getElementById('btnModalPickup').addEventListener('click', () => {
            pickupGroundItems(item.uid);
            if (state.inventoryOpen && !state.player.isDead && !state.player.isUnconscious) {
                state.selectedItemSource = 'INVENTORY';
                renderInventoryModal();
            }
        });
    } else {
        const primaryLabel = item.category === 'CONSUMABLE'
            ? 'Drink / Use'
            : (item.category === 'FOOD'
                ? 'Eat Ration'
                : (item.category === 'WEAPON' || item.category === 'ARMOR' || item.category === 'LIGHT' || item.category === 'SHIELD' ? 'Equip & Swap' : null));

        actionsEl.innerHTML = `
            ${primaryLabel ? `<button id="btnModalEquip" class="flex-1 py-1.5 px-3 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-500/50 text-amber-300 font-semibold">${primaryLabel}</button>` : ''}
            <button id="btnModalDrop" class="py-1.5 px-3 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 font-semibold">
                Drop
            </button>
        `;
        if (primaryLabel) {
            document.getElementById('btnModalEquip').addEventListener('click', () => {
                equipItemFromBackpack(item.uid);
            });
        }
        document.getElementById('btnModalDrop').addEventListener('click', () => dropItemFromBackpack(item.uid));
    }
}

// =========================================================================
// 5. LOOK / INSPECT MODE ([L]) & HEX FOV RAYCASTING (REVEALS DISCOVERIES!)
// =========================================================================

function describeHexAt(col, row) {
    if (!inBounds(col, row)) {
        return { coords: `(${col}, ${row})`, summary: 'Out of Bounds', detail: 'Impenetrable bedrock outside the dungeon.' };
    }

    const cell = getCell(col, row);
    const dist = offsetDistance(state.player.col, state.player.row, col, row);
    const isRevealed = (DEBUG_MODE && state.revealAll) || cell.explored;
    const isLit = (DEBUG_MODE && state.revealAll) || cell.visible;

    if (!isRevealed) {
        return {
            coords: `(${col}, ${row}) • ${dist} yd`,
            summary: 'Unexplored Darkness',
            detail: 'You have not yet mapped or illuminated this hex.'
        };
    }

    const parts = [];
    const lockLabel = (cell.type.id === 'DOOR_CLOSED' && cell.locked) ? ' [Locked]' : '';
    const mpInfo = cell.type.walkable ? ` (${cell.type.moveCost} MP)` : ' (Impassable)';
    parts.push(`${cell.type.name}${lockLabel}${mpInfo}${isLit ? '' : ' [Remembered]'}`);

    if (cell.discovery) {
        parts.push(`Discovery: ${cell.discovery.name} (${cell.discovery.glyph}) — ${cell.discovery.description}`);
    }

    if (col === state.player.col && row === state.player.row) {
        const p = state.player;
        const vital = getVitalCondition(p);
        const defStr = `D${p.dodge}/P${p.parry > 0 ? `${p.parry}${p.parryUnbalanced ? 'U' : ''}` : '—'}${p.block > 0 ? `/B${p.block}` : ''}`;
        parts.push(`You (@) — HP ${p.hp}/${p.maxHp} [${vital.label}], DR ${p.dr}, DB +${p.db}, Def ${defStr}, CP ${p.unspentCp}`);
    }

    if (isLit) {
        const ent = getInhabitantAt(col, row);
        if (ent) {
            const status = ent.alerted ? 'Hostile' : 'Unaware';
            const shieldTpl = ent.equippedShieldId ? ITEM_TEMPLATES[ent.equippedShieldId] : null;
            const shieldClause = shieldTpl ? `, Shield: ${shieldTpl.name} (DB +${shieldTpl.db})` : '';
            parts.push(`${ent.name} (${ent.glyph}) — HP ${ent.hp}/${ent.maxHp}, DR ${ent.dr}, Weapon: ${ent.weapon}${shieldClause} [${status}]`);
        }
    }

    if (cell.items && cell.items.length > 0) {
        const itemNames = cell.items.map(it => `${it.name} (${it.glyph})`).join(', ');
        parts.push(`Ground Loot: ${itemNames}`);
    }

    return {
        coords: `(${col}, ${row}) • ${dist} yd`,
        summary: parts.join(' | '),
        detail: parts.join(' • ')
    };
}

function toggleLookMode(forceState = null) {
    state.lookMode = forceState !== null ? forceState : !state.lookMode;
    const panel = document.getElementById('lookPanel');
    const btn = document.getElementById('btnLookMode');

    if (state.lookMode) {
        state.awaitingDoorDirection = false;
        hidePromptBanner();
        state.lookCursor = { col: state.player.col, row: state.player.row };
        panel.classList.remove('hidden');
        btn.classList.add('bg-sky-500/25', 'border-sky-300');
        updateLookPanel();
        logMessage('Entered Look Mode [W E A D Z X to pan cursor, L or Esc to exit].', 'interact');
    } else {
        panel.classList.add('hidden');
        btn.classList.remove('bg-sky-500/25', 'border-sky-300');
        centerCameraOnPlayer(false);
    }
}

function moveLookCursor(dirKey) {
    const nb = getNeighborOffset(state.lookCursor.col, state.lookCursor.row, dirKey);
    if (!inBounds(nb.col, nb.row)) return;
    state.lookCursor = { col: nb.col, row: nb.row };

    const worldPos = offsetToPixel(nb.col, nb.row, state.camera.hexSize);
    state.camera.targetX = worldPos.x;
    state.camera.targetY = worldPos.y;
    updateLookPanel();
}

function updateLookPanel() {
    const info = describeHexAt(state.lookCursor.col, state.lookCursor.row);
    document.getElementById('lookCoords').textContent = info.coords;
    document.getElementById('lookDetails').textContent = info.detail;
}

function computeFOV() {
    for (let r = 0; r < MAP_ROWS; r++) {
        for (let c = 0; c < MAP_COLS; c++) {
            state.grid[r][c].visible = false;
            state.grid[r][c].lightDist = Infinity;
        }
    }

    const pCol = state.player.col;
    const pRow = state.player.row;
    const radius = Math.max(0, state.player.lightRadius);
    const newlyRevealedDiscoveries = [];

    if (radius === 0) {
        const selfCell = getCell(pCol, pRow);
        if (selfCell) {
            selfCell.visible = true;
            selfCell.explored = true;
            selfCell.lightDist = 0;
            if (selfCell.discovery && !selfCell.discovery.discovered) {
                newlyRevealedDiscoveries.push(selfCell.discovery);
            }
        }
    } else {
        const minR = Math.max(0, pRow - radius - 2);
        const maxR = Math.min(MAP_ROWS - 1, pRow + radius + 2);
        const minC = Math.max(0, pCol - radius - 2);
        const maxC = Math.min(MAP_COLS - 1, pCol + radius + 2);

        for (let r = minR; r <= maxR; r++) {
            for (let c = minC; c <= maxC; c++) {
                const dist = offsetDistance(pCol, pRow, c, r);
                if (dist > radius) continue;

                const ray = offsetLineDraw(pCol, pRow, c, r);
                let blocked = false;
                for (let i = 1; i < ray.length; i++) {
                    const step = getCell(ray[i].col, ray[i].row);
                    if (!step) {
                        blocked = true;
                        break;
                    }
                    if (i === ray.length - 1) break;
                    if (step.type.opaque) {
                        blocked = true;
                        break;
                    }
                }

                if (!blocked) {
                    const cell = state.grid[r][c];
                    cell.visible = true;
                    cell.explored = true;
                    cell.lightDist = dist;
                    if (cell.discovery && !cell.discovery.discovered) {
                        newlyRevealedDiscoveries.push(cell.discovery);
                    }
                }
            }
        }
    }

    for (const disc of newlyRevealedDiscoveries) {
        triggerDiscoveryReveal(disc);
    }

    // Danger Sense Advantage (B57): secret Per check when an unseen ambush predator lurks just outside light radius (4-5 yds)
    if (hasAdvantage(state.player, 'danger_sense')) {
        for (const ent of state.inhabitants) {
            if (!isLivingInhabitant(ent)) continue;
            const cell = getCell(ent.col, ent.row);
            if (cell && cell.visible) continue;
            const d = offsetDistance(pCol, pRow, ent.col, ent.row);
            if (d <= radius + 2 && !state.player.sensedDangerUids.includes(ent.uid)) {
                state.player.sensedDangerUids.push(ent.uid);
                const senseCheck = evaluateGurpsRoll(state.player.per);
                if (senseCheck.success) {
                    logMessage(`Danger Sense tingles — something hostile lurks just beyond your torchlight!`, 'interact');
                }
            }
        }
    }
}

// =========================================================================
// 6. MOVEMENT, LOCKPICKING DOORS, INHABITANT AI & COMBAT.JS DELEGATION
// =========================================================================

const actionLogEl = document.getElementById('actionLog');

function logMessage(text, category = 'normal') {
    const entry = document.createElement('div');
    const colors = {
        normal: 'text-slate-300',
        move: 'text-slate-200',
        interact: 'text-amber-300',
        warn: 'text-rose-400',
        combat: 'text-orange-300',
        system: 'text-emerald-400'
    };
    entry.className = `${colors[category] || colors.normal} leading-snug`;
    entry.innerHTML = `<span class="text-slate-500">[D${state.dungeonLevel}:T${state.turn}]</span> ${text}`;
    actionLogEl.appendChild(entry);
    actionLogEl.scrollTop = actionLogEl.scrollHeight;
}

function hasNearbyAlertedOrVisibleThreats() {
    return state.inhabitants.some(ent => {
        if (!isLivingInhabitant(ent)) return false;
        if (ent.alerted && offsetDistance(ent.col, ent.row, state.player.col, state.player.row) <= 8) return true;
        const cell = getCell(ent.col, ent.row);
        return Boolean(cell && cell.visible);
    });
}

function advanceWorldTime(dt) {
    if (dt <= 0) return;
    state.worldTime += dt;
    const snap = val => (Math.abs(val) < 1e-6 ? 0 : val);
    state.player.energy = snap((state.player.energy || 0) + dt * (state.player.energyRate || 1.0));
    for (const ent of state.inhabitants) {
        if (!isLivingInhabitant(ent)) continue;
        ent.energy = snap((ent.energy || 0) + dt * (ent.energyRate || 1.0));
    }

    state.elapsedSeconds = Number((state.worldTime / ENERGY_PER_SECOND).toFixed(1));
    state.turn = Math.floor((state.worldTime + 1e-6) / ENERGY_PER_SECOND) + 1;

    const wholeSeconds = Math.floor((state.worldTime + 1e-6) / ENERGY_PER_SECOND);
    while (state.lastWholeSecondTick < wholeSeconds) {
        state.lastWholeSecondTick += 1;
        tickHunger(1, state.lastWholeSecondTick);
        if (!state.player.isDead) {
            const tickTime = state.lastWholeSecondTick * ENERGY_PER_SECOND;
            tickPlayerCombatEffectsOnTurnEnd(state.player, hasNearbyAlertedOrVisibleThreats(), logMessage, tickTime);
        }
    }
}

function spendPlayerEnergy(cost, { isStep = false, stepCostForDiscount = 0 } = {}) {
    if (isStep) {
        state.player.pendingStepDiscount = Math.min(stepCostForDiscount, 80);
        state.player.pendingStepTime = state.worldTime;
    } else {
        state.player.pendingStepDiscount = 0;
        state.player.pendingStepTime = -Infinity;
    }
    state.player.energy = (state.player.energy || 0) - cost;
    runEnergyScheduler();
}

function runEnergyScheduler() {
    const MAX_SCHEDULER_STEPS = 2000;
    let unconsciousBurst = 0;

    for (let step = 0; step < MAX_SCHEDULER_STEPS; step++) {
        if (state.player.isDead) break;
        pruneActorWorldTimeStates(state.player, state.worldTime);

        const readyActors = [];
        if ((state.player.energy || 0) >= 0) {
            readyActors.push({ kind: 'PLAYER', actor: state.player, speed: state.player.basicSpeed || 5.75 });
        }
        for (const ent of state.inhabitants) {
            if (!isLivingInhabitant(ent)) continue;
            if ((ent.energy || 0) >= 0) {
                readyActors.push({
                    kind: 'INHABITANT',
                    actor: ent,
                    speed: ent.basicSpeed || ((ent.dx + ent.ht) / 4)
                });
            }
        }

        if (readyActors.length === 0) {
            let minDt = Infinity;
            if ((state.player.energy || 0) < 0) {
                const dtP = -state.player.energy / (state.player.energyRate || 1.0);
                if (dtP < minDt) minDt = dtP;
            }
            for (const ent of state.inhabitants) {
                if (!isLivingInhabitant(ent)) continue;
                if ((ent.energy || 0) < 0) {
                    const dtE = -ent.energy / (ent.energyRate || 1.0);
                    if (dtE < minDt) minDt = dtE;
                }
            }
            if (!Number.isFinite(minDt) || minDt <= 0) break;
            advanceWorldTime(minDt);
            continue;
        }

        // Highest Basic Speed acts first; Player wins exact ties
        readyActors.sort((a, b) => {
            if (b.speed !== a.speed) return b.speed - a.speed;
            return a.kind === 'PLAYER' ? -1 : 1;
        });

        const next = readyActors[0];
        if (next.kind === 'PLAYER') {
            if (state.player.isUnconscious) {
                if (unconsciousBurst >= 4) break;
                unconsciousBurst++;
                state.player.energy -= ENERGY_PER_SECOND;
                continue;
            }
            break;
        }

        processSingleInhabitantAction(next.actor);
        recalculatePlayerStats();
    }

    recalculatePlayerStats();
    computeFOV();
    updateHUD();
    if (state.minimapOpen) renderMinimap();
    if (state.player.isDead) {
        showDeathModalIfDead();
    }
}

function processSingleInhabitantAction(ent) {
    pruneActorWorldTimeStates(ent, state.worldTime);
    if (!isLivingInhabitant(ent) || state.player.isDead) {
        ent.energy = (ent.energy || 0) - ENERGY_PER_SECOND;
        return;
    }

    // Player Stealth skill reduces monster detection range!
    const stealthLvl = getSkillEffectiveLevel(state.player, 'stealth');
    const spotRange = Math.max(4, 7 - Math.max(0, Math.floor((stealthLvl - 11) / 2)));
    const distToPlayer = offsetDistance(ent.col, ent.row, state.player.col, state.player.row);

    if (distToPlayer <= spotRange) {
        const ray = offsetLineDraw(ent.col, ent.row, state.player.col, state.player.row);
        let sightBlocked = false;
        for (let i = 1; i < ray.length - 1; i++) {
            const c = getCell(ray[i].col, ray[i].row);
            if (!c || c.type.opaque) {
                sightBlocked = true;
                break;
            }
        }
        if (!sightBlocked) {
            if (!ent.alerted && getCell(ent.col, ent.row)?.visible) {
                logMessage(`${ent.name} (${ent.glyph}) spots you and prepares to engage!`, 'warn');
            }
            ent.alerted = true;
        }
    } else if (distToPlayer > 14) {
        ent.alerted = false;
    }

    if (ent.isStunned) {
        const rec = evaluateGurpsRoll(ent.ht);
        if (rec.success) {
            ent.isStunned = false;
            if (getCell(ent.col, ent.row)?.visible) {
                logMessage(`${ent.name} shakes off its stun!`, 'combat');
            }
        }
        ent.pendingStepDiscount = 0;
        ent.pendingStepTime = -Infinity;
        ent.energy = (ent.energy || 0) - ENERGY_PER_SECOND;
        return;
    }

    if (distToPlayer === 1 && ent.alerted) {
        let attackCost = ENERGY_PER_SECOND;
        if (
            ent.pendingStepDiscount > 0 &&
            (state.worldTime - ent.pendingStepTime) <= ENERGY_PER_SECOND
        ) {
            attackCost = Math.max(20, ENERGY_PER_SECOND - ent.pendingStepDiscount);
        }
        ent.pendingStepDiscount = 0;
        ent.pendingStepTime = -Infinity;

        resolveInhabitantMeleeAttack({
            attacker: ent,
            player: state.player,
            logFn: logMessage,
            worldTime: state.worldTime
        });
        ent.energy = (ent.energy || 0) - attackCost;
        return;
    }

    const entCond = getVitalCondition(ent);
    const effMove = Math.max(1, entCond.halveMoveAndDodge ? Math.ceil((ent.move || 5) / 2) : (ent.move || 5));

    let chosenDir = null;
    if (ent.alerted && ent.behavior !== 'GUARD') {
        let bestDist = distToPlayer;
        for (const dirKey of Object.keys(HEX_DIRECTIONS)) {
            const nb = getNeighborOffset(ent.col, ent.row, dirKey);
            const cell = getCell(nb.col, nb.row);
            if (!cell) continue;
            if (nb.col === state.player.col && nb.row === state.player.row) continue;
            if (getInhabitantAt(nb.col, nb.row)) continue;

            if (cell.type.id === 'DOOR_CLOSED' && !cell.locked && ent.iq >= 7) {
                cell.type = TILE_TYPES.DOOR_OPEN;
                if (cell.visible) {
                    logMessage(`${ent.name} swings open a wooden door!`, 'warn');
                }
                ent.pendingStepDiscount = 0;
                ent.pendingStepTime = -Infinity;
                ent.energy = (ent.energy || 0) - ENERGY_PER_SECOND;
                return;
            }

            if (!cell.type.walkable) continue;
            const d = offsetDistance(nb.col, nb.row, state.player.col, state.player.row);
            if (d < bestDist) {
                bestDist = d;
                chosenDir = dirKey;
            }
        }
    } else if (Math.random() < 0.35) {
        const dirs = Object.keys(HEX_DIRECTIONS);
        const randomDir = dirs[Math.floor(Math.random() * dirs.length)];
        const nb = getNeighborOffset(ent.col, ent.row, randomDir);
        const cell = getCell(nb.col, nb.row);
        if (
            cell &&
            cell.type.walkable &&
            !(nb.col === state.player.col && nb.row === state.player.row) &&
            !getInhabitantAt(nb.col, nb.row)
        ) {
            chosenDir = randomDir;
        }
    }

    if (chosenDir) {
        const nb = getNeighborOffset(ent.col, ent.row, chosenDir);
        const destCell = getCell(nb.col, nb.row);
        const tileMoveCost = (destCell && destCell.type && destCell.type.moveCost) ? destCell.type.moveCost : 1;
        const baseStepCost = ENERGY_PER_SECOND / effMove;
        const stepCost = baseStepCost * tileMoveCost;
        ent.col = nb.col;
        ent.row = nb.row;
        ent.facing = chosenDir;
        ent.pendingStepDiscount = Math.min(baseStepCost, 80);
        ent.pendingStepTime = state.worldTime;
        ent.energy = (ent.energy || 0) - stepCost;
    } else {
        ent.pendingStepDiscount = 0;
        ent.pendingStepTime = -Infinity;
        ent.energy = (ent.energy || 0) - ENERGY_PER_SECOND;
    }
}

function handlePlayerBumpAttack(ent, dir) {
    if (state.player.isDead) return;

    if (!checkConsciousnessForActiveManeuver(state.player, `attack ${ent.name}`, logMessage, state.worldTime)) {
        spendPlayerEnergy(ENERGY_PER_SECOND);
        return;
    }

    let attackCost = ENERGY_PER_SECOND;
    if (
        state.player.pendingStepDiscount > 0 &&
        (state.worldTime - state.player.pendingStepTime) <= ENERGY_PER_SECOND
    ) {
        attackCost = Math.max(20, ENERGY_PER_SECOND - state.player.pendingStepDiscount);
    }

    triggerBumpAnimation(dir);
    resolvePlayerMeleeAttack({
        player: state.player,
        target: ent,
        onTargetSlain: (slainEnt) => {
            state.player.kills += 1;
            const deathCell = getCell(slainEnt.col, slainEnt.row);
            let dropNotice = '';
            if (deathCell && slainEnt.inventory && slainEnt.inventory.length > 0) {
                for (const lootItem of slainEnt.inventory) {
                    addItemToList(deathCell.items, lootItem);
                }
                dropNotice = ` Dropped: ${slainEnt.inventory.map(it => it.name).join(', ')}.`;
            }
            state.inhabitants = state.inhabitants.filter(e => e.uid !== slainEnt.uid);
            if (state.level) state.level.inhabitants = state.inhabitants;
            return dropNotice;
        },
        logFn: logMessage,
        worldTime: state.worldTime
    });

    spendPlayerEnergy(attackCost);
}

function handleUseStairs(requestedDirection = null) {
    if (state.player.isDead) return;

    const currentCell = getCell(state.player.col, state.player.row);
    if (!currentCell) return;

    if (currentCell.type.id === 'STAIRS_DOWN' || currentCell.type.id === 'STAIRS_UP') {
        if (!checkConsciousnessForActiveManeuver(state.player, 'climb the stairs', logMessage, state.worldTime)) {
            spendPlayerEnergy(ENERGY_PER_SECOND);
            return;
        }
    }

    if (currentCell.type.id === 'STAIRS_DOWN') {
        if (requestedDirection === 'UP') {
            logMessage('These spiral stairs lead downward (>), not up.', 'warn');
            return;
        }
        state.dungeonLevel += 1;
        logMessage(`You descend the spiral staircase to Dungeon Depth ${state.dungeonLevel}...`, 'system');
        generateDungeon80x80();
        return;
    }

    if (currentCell.type.id === 'STAIRS_UP') {
        if (requestedDirection === 'DOWN') {
            logMessage('These stone stairs lead upward (<), not down.', 'warn');
            return;
        }
        if (state.dungeonLevel <= 1) {
            logMessage('You are at Depth 1; the surface exit is barred by a heavy portcullis.', 'warn');
            return;
        }
        state.dungeonLevel -= 1;
        logMessage(`You ascend the stone stairs back to Dungeon Depth ${state.dungeonLevel}...`, 'system');
        generateDungeon80x80();
        return;
    }

    logMessage('You are not standing on a staircase (< or >).', 'warn');
}

function triggerBumpAnimation(dir) {
    if (!dir) return;
    state.bumpAnim.dx = Math.cos(dir.angle) * 6;
    state.bumpAnim.dy = Math.sin(dir.angle) * 6;
    state.bumpAnim.progress = 1.0;
}

function hidePromptBanner() {
    const banner = document.getElementById('promptBanner');
    if (banner) banner.classList.add('hidden');
}

function showPromptBanner(text) {
    const banner = document.getElementById('promptBanner');
    const textEl = document.getElementById('promptText');
    if (textEl) textEl.textContent = text;
    if (banner) banner.classList.remove('hidden');
}

function initiateDoorInteraction() {
    if (state.player.isDead) return;

    if (state.awaitingDoorDirection) {
        state.awaitingDoorDirection = false;
        hidePromptBanner();
        logMessage('Cancelled door action.', 'normal');
        return;
    }

    const adjacentDoors = [];
    for (const dirKey of Object.keys(HEX_DIRECTIONS)) {
        const nb = getNeighborOffset(state.player.col, state.player.row, dirKey);
        const cell = getCell(nb.col, nb.row);
        if (cell && (cell.type.id === 'DOOR_CLOSED' || cell.type.id === 'DOOR_OPEN')) {
            adjacentDoors.push(dirKey);
        }
    }

    if (adjacentDoors.length === 0) {
        logMessage('There are no adjacent doors to open or close.', 'warn');
        return;
    }

    if (adjacentDoors.length === 1) {
        toggleDoorInDirection(adjacentDoors[0]);
    } else {
        state.awaitingDoorDirection = true;
        showPromptBanner('Open/Close/Pick door in which direction? [W E A D Z X] or [Esc]');
        logMessage('Multiple doors adjacent — press direction key [W E A D Z X].', 'interact');
    }
}

/** Uses the player's GURPS Lockpicking skill to attempt picking a locked door */
function attemptLockpickOnDoor(cell, dir) {
    const lockpickLvl = getSkillEffectiveLevel(state.player, 'lockpicking');
    triggerBumpAnimation(dir);
    const check = evaluateGurpsRoll(lockpickLvl);

    if (check.success) {
        cell.locked = false;
        cell.type = TILE_TYPES.DOOR_OPEN;
        computeFOV();
        logMessage(
            `Lockpicking SUCCESS (rolled ${check.roll} vs ${lockpickLvl})! You pick the iron lock and swing open the door to the ${dir.label}.`,
            'system'
        );
    } else {
        logMessage(
            `The door to the ${dir.label} is LOCKED — Lockpicking attempt failed (rolled ${check.roll} vs ${lockpickLvl}). Press [O] to try again.`,
            'warn'
        );
    }
    spendPlayerEnergy(ENERGY_PER_SECOND);
}

function toggleDoorInDirection(dirKey) {
    if (state.player.isDead) return;
    state.awaitingDoorDirection = false;
    hidePromptBanner();

    const dir = HEX_DIRECTIONS[dirKey];
    if (!dir) return;

    if (!checkConsciousnessForActiveManeuver(state.player, 'work a door', logMessage, state.worldTime)) {
        spendPlayerEnergy(ENERGY_PER_SECOND);
        return;
    }

    state.player.facing = dirKey;
    const nb = getNeighborOffset(state.player.col, state.player.row, dirKey);
    const cell = getCell(nb.col, nb.row);

    if (!cell || (cell.type.id !== 'DOOR_CLOSED' && cell.type.id !== 'DOOR_OPEN')) {
        logMessage(`There is no door to the ${dir.label} (${dir.arrow}).`, 'warn');
        updateHUD();
        return;
    }

    if (cell.type.id === 'DOOR_CLOSED') {
        if (cell.locked) {
            attemptLockpickOnDoor(cell, dir);
            return;
        }
        cell.type = TILE_TYPES.DOOR_OPEN;
        triggerBumpAnimation(dir);
        computeFOV();
        logMessage(`You unlatch and open the wooden door to the ${dir.label} (${dir.arrow}) (Ready maneuver).`, 'interact');
        spendPlayerEnergy(ENERGY_PER_SECOND);
    } else {
        if (getInhabitantAt(nb.col, nb.row)) {
            logMessage(`An inhabitant stands in the doorway to the ${dir.label}!`, 'warn');
            updateHUD();
            return;
        }
        cell.type = TILE_TYPES.DOOR_CLOSED;
        triggerBumpAnimation(dir);
        computeFOV();
        logMessage(`You pull the wooden door shut to the ${dir.label} (${dir.arrow}) (Ready maneuver).`, 'interact');
        spendPlayerEnergy(ENERGY_PER_SECOND);
    }
}

function handleMove(dirKey) {
    if (state.lookMode) {
        moveLookCursor(dirKey);
        return;
    }

    if (state.player.isDead) return;

    if (state.awaitingDoorDirection) {
        toggleDoorInDirection(dirKey);
        return;
    }

    const dir = HEX_DIRECTIONS[dirKey];
    if (!dir) return;

    state.player.facing = dirKey;

    const nb = getNeighborOffset(state.player.col, state.player.row, dirKey);
    const targetCell = getCell(nb.col, nb.row);

    if (!targetCell) {
        triggerBumpAnimation(dir);
        logMessage(`Solid bedrock blocks the ${dir.label}.`, 'warn');
        updateHUD();
        return;
    }

    const occupant = getInhabitantAt(nb.col, nb.row);
    if (occupant) {
        handlePlayerBumpAttack(occupant, dir);
        return;
    }

    if (state.player.hp <= 0 || state.player.isStunned || state.player.isUnconscious) {
        if (!checkConsciousnessForActiveManeuver(state.player, 'move', logMessage, state.worldTime)) {
            spendPlayerEnergy(ENERGY_PER_SECOND);
            return;
        }
    }

    if (targetCell.type.id === 'DOOR_CLOSED') {
        if (targetCell.locked) {
            attemptLockpickOnDoor(targetCell, dir);
            return;
        }
        targetCell.type = TILE_TYPES.DOOR_OPEN;
        triggerBumpAnimation(dir);
        computeFOV();
        logMessage(`You unlatch and swing open the wooden door to the ${dir.label} (${dir.arrow}) (Ready maneuver).`, 'interact');
        spendPlayerEnergy(ENERGY_PER_SECOND);
        return;
    }

    if (!targetCell.type.walkable) {
        triggerBumpAnimation(dir);
        if (targetCell.discovery && targetCell.discovery.discovered) {
            logMessage(`You examine ${targetCell.discovery.name}: ${targetCell.discovery.description}`, 'interact');
        } else {
            logMessage(`Blocked by ${targetCell.type.name} (${dir.arrow}).`, 'warn');
        }
        updateHUD();
        return;
    }

    const cost = targetCell.type.moveCost;
    const baseMove = Math.max(1, state.player.basicMove);
    const baseStepCost = ENERGY_PER_SECOND / baseMove;
    const stepEnergyCost = baseStepCost * cost;

    state.player.col = nb.col;
    state.player.row = nb.row;

    if (targetCell.discovery && targetCell.discovery.discovered) {
        logMessage(`You stand beside ${targetCell.discovery.name} (${targetCell.discovery.glyph}). Press [C] to view your Character Sheet & Journal.`, 'interact');
    }

    if (targetCell.items && targetCell.items.length > 0) {
        if (!hasVisibleLivingEnemy()) {
            const autoPicked = [];
            for (let i = targetCell.items.length - 1; i >= 0; i--) {
                const groundIt = targetCell.items[i];
                if (isStackableItem(groundIt) &&
                    state.player.inventory.some(invIt => invIt.templateId === groundIt.templateId)) {
                    targetCell.items.splice(i, 1);
                    addItemToInventory(groundIt);
                    autoPicked.push(`${groundIt.name}${(groundIt.qty || 1) > 1 ? ` (x${groundIt.qty})` : ''}`);
                }
            }
            if (autoPicked.length > 0) {
                recalculatePlayerStats();
                logMessage(`Auto-picked up and stacked: ${autoPicked.reverse().join(', ')}.`, 'system');
            }
        }
        if (targetCell.items.length > 0) {
            const names = targetCell.items
                .map(it => `${it.name}${(it.qty || 1) > 1 ? ` (x${it.qty})` : ''}`)
                .join(', ');
            logMessage(`You see lying here: ${names}. Press [G] to pick up or [I] to compare.`, 'interact');
        }
    }
    if (targetCell.type.id === 'STAIRS_DOWN') {
        logMessage(`You step onto Spiral Stairs Down (>). Press [>] or [Enter] to descend.`, 'system');
    } else if (targetCell.type.id === 'STAIRS_UP') {
        logMessage(`You step onto Stone Stairs Up (<). Press [<] or [Enter] to ascend.`, 'system');
    } else if (cost > 1) {
        logMessage(`Step ${dir.arrow} onto ${targetCell.type.name} [Bad Footing: 2× step cost].`, 'move');
    }

    centerCameraOnPlayer(false);
    spendPlayerEnergy(stepEnergyCost, { isStep: true, stepCostForDiscount: baseStepCost });
}

function handleDoNothingWait() {
    if (state.player.isDead) return;
    if (state.awaitingDoorDirection) {
        state.awaitingDoorDirection = false;
        hidePromptBanner();
    }
    state.player.allOutDefenseUntil = 0;
    state.player.allOutDefenseType = 'NONE';
    const statusNote = state.player.hp <= 0
        ? ' (steadying yourself at ≤0 HP — no HT consciousness roll required)'
        : '';
    logMessage(`You take the Do Nothing / Wait maneuver (1.0s)${statusNote}.`, 'system');
    spendPlayerEnergy(ENERGY_PER_SECOND);
}

function handleAllOutDefense() {
    if (state.player.isDead) return;
    if (state.awaitingDoorDirection) {
        state.awaitingDoorDirection = false;
        hidePromptBanner();
    }
    if (!checkConsciousnessForActiveManeuver(state.player, 'take All-Out Defense', logMessage, state.worldTime)) {
        spendPlayerEnergy(ENERGY_PER_SECOND);
        return;
    }
    state.player.allOutDefenseType = 'DOUBLE';
    state.player.allOutDefenseUntil = state.worldTime + ENERGY_PER_SECOND;
    logMessage(
        'You take the All-Out Defense (Double Defense) maneuver for 1.0s — if your first Active Defense fails, you may attempt a second different defense!',
        'system'
    );
    spendPlayerEnergy(ENERGY_PER_SECOND);
}

function handleWaitOrDefend() {
    if (hasVisibleLivingEnemy()) {
        handleAllOutDefense();
    } else {
        handleDoNothingWait();
    }
}

function handleRest() {
    if (state.player.isDead) return;
    if (state.awaitingDoorDirection) {
        state.awaitingDoorDirection = false;
        hidePromptBanner();
    }

    if (hasVisibleLivingEnemy()) {
        logMessage('You cannot rest with enemies in sight!', 'warn');
        return;
    }

    if (state.player.fp >= state.player.maxFp && state.player.hp >= state.player.maxHp) {
        logMessage('You are already fully rested (FP and HP at maximum).', 'normal');
        spendPlayerEnergy(ENERGY_PER_SECOND);
        return;
    }

    // Fit Advantage (B55) recovers FP twice as fast! (1 FP per 2s instead of 3s)
    const fpInterval = hasAdvantage(state.player, 'fit') ? 2 : 3;
    let turnsRested = 0;
    let fpRecovered = 0;
    for (let i = 0; i < 10; i++) {
        if (state.player.isDead) break;
        turnsRested++;
        spendPlayerEnergy(ENERGY_PER_SECOND);

        if (turnsRested % fpInterval === 0 && state.player.fp < state.player.maxFp && state.player.hunger > 0) {
            state.player.fp += 1;
            fpRecovered += 1;
        }

        if (hasVisibleLivingEnemy()) {
            logMessage(`Rest interrupted after ${turnsRested}s — an enemy enters your light! (+${fpRecovered} FP)`, 'warn');
            updateHUD();
            return;
        }

        if (state.player.fp >= state.player.maxFp) {
            break;
        }
    }

    if (!state.player.isDead) {
        const fitNote = hasAdvantage(state.player, 'fit') ? ' [Fit]' : '';
        logMessage(`You rest quietly for ${turnsRested}s${fitNote} and recover ${fpRecovered} FP (${state.player.fp}/${state.player.maxFp} FP).`, 'system');
    }
    updateHUD();
}

// =========================================================================
// 7. HUD & MINIMAP CARTOGRAPHY RENDERER
// =========================================================================

function updateHUD() {
    recalculatePlayerStats();
    pruneActorWorldTimeStates(state.player, state.worldTime);
    ensureCharacterToolbarButton();

    const cpBadge = document.getElementById('hudCpBadge');
    if (cpBadge) cpBadge.textContent = `${state.player.unspentCp} CP`;

    const stEl = document.getElementById('statSt');
    if (stEl) stEl.textContent = state.player.st;
    const dxEl = document.getElementById('statDx');
    if (dxEl) dxEl.textContent = state.player.dx;
    const iqEl = document.getElementById('statIq');
    if (iqEl) iqEl.textContent = state.player.iq;
    const htEl = document.getElementById('statHt');
    if (htEl) htEl.textContent = state.player.ht;

    document.getElementById('hudDepth').textContent = state.dungeonLevel;
    document.getElementById('hudLightName').textContent = state.player.lightSourceName;
    document.getElementById('hudLightRadius').textContent = state.player.lightRadius;
    document.getElementById('statDepth').textContent = state.dungeonLevel;
    document.getElementById('minimapDepth').textContent = state.dungeonLevel;
    document.getElementById('statTurn').textContent = state.turn;
    document.getElementById('statTime').textContent = state.elapsedSeconds.toFixed(1);
    document.getElementById('statCoords').textContent = `(${state.player.col}, ${state.player.row})`;

    const vital = getVitalCondition(state.player);
    const hpEl = document.getElementById('statHp');
    hpEl.textContent = `${state.player.hp}/${state.player.maxHp}`;
    hpEl.className = vital.badgeClass;

    const p = state.player;
    document.getElementById('statFp').textContent = `${p.fp}/${p.maxFp}`;
    document.getElementById('statDodge').textContent = p.dodge;
    document.getElementById('statBasicMove').textContent = p.basicMove;

    let defRow = document.getElementById('hudActiveDefensesRow');
    if (!defRow) {
        const secCard = document.getElementById('statDodge')?.parentElement?.parentElement?.parentElement;
        if (secCard) {
            defRow = document.createElement('div');
            defRow.id = 'hudActiveDefensesRow';
            defRow.className = 'mt-1.5 pt-1 border-t border-[#1d2432] flex items-center justify-between text-[10px] text-slate-400';
            secCard.appendChild(defRow);
        }
    }
    if (defRow) {
        const parryStr = p.parry > 0 ? `${p.parry}${p.parryUnbalanced ? 'U' : ''}` : '—';
        const blockStr = p.block > 0 ? `${p.block}` : '—';
        defRow.innerHTML = `<span>Parry <strong class="text-amber-300">${parryStr}</strong></span><span>Block <strong class="text-sky-300">${blockStr}</strong></span><span>DB <strong class="text-emerald-300">+${p.db}</strong></span>`;
    }

    const aodActive = isAllOutDefenseActive(p, state.worldTime);
    const shockTag = p.shockPenalty < 0 ? ` • Shock ${p.shockPenalty}` : '';
    const stunTag = p.isStunned ? ' • STUNNED' : '';
    const aodTag = aodActive ? ' • All-Out Def' : '';
    const dbTag = p.db > 0 ? ` • DB +${p.db}` : '';
    const pts = computeCharacterPointBreakdown(p);
    document.getElementById('statHeaderSub').textContent =
        `${pts.grandTotal} PT • ${vital.label}${aodTag}${shockTag}${stunTag} • CP: ${p.unspentCp} • DR ${p.dr}${dbTag}`;

    const eqW = p.equippedWeapon;
    const eqA = p.equippedArmor;
    const eqOff = p.equippedOffhand;
    const parryBadge = p.parry > 0 ? `, P ${p.parry}${p.parryUnbalanced ? 'U' : ''}` : '';
    document.getElementById('hudWeapon').textContent = eqW
        ? `${eqW.name} (${formatWeaponDamage(eqW)}, Sk ${p.weaponSkill}${parryBadge})`
        : `Unarmed (${formatWeaponDamage(null)}, Sk ${p.weaponSkill}${parryBadge})`;
    document.getElementById('hudArmor').textContent = eqA
        ? `${eqA.name} (DR ${eqA.dr}${p.db > 0 ? ` • DB +${p.db}` : ''})`
        : `Unarmored (DR 0${p.db > 0 ? ` • DB +${p.db}` : ''})`;

    const lightEl = document.getElementById('statLightSource');
    if (lightEl) {
        const lightLabelEl = lightEl.previousElementSibling;
        if (eqOff && eqOff.category === 'SHIELD') {
            if (lightLabelEl) lightLabelEl.textContent = 'Off-Hand Shield';
            lightEl.className = 'font-semibold text-sky-300';
            lightEl.textContent = `${eqOff.name} (DB +${eqOff.db}, Blk ${p.block})`;
        } else if (eqOff && eqOff.category === 'LIGHT') {
            if (lightLabelEl) lightLabelEl.textContent = 'Off-Hand Light';
            lightEl.className = 'font-semibold text-amber-300';
            lightEl.textContent = `${p.lightSourceName} — ${p.lightRadius} yd`;
        } else {
            if (lightLabelEl) lightLabelEl.textContent = 'Off-Hand';
            lightEl.className = 'font-semibold text-slate-400';
            lightEl.textContent = 'Empty (Dark)';
        }
    }

    const hs = getHungerState();
    const hungerPct = Math.round((state.player.hunger / state.player.maxHunger) * 100);
    const hungerEl = document.getElementById('statHungerStatus');
    hungerEl.className = `font-semibold ${hs.color}`;
    hungerEl.textContent = `${hs.label} (${hungerPct}%)`;

    const f = HEX_DIRECTIONS[state.player.facing];
    document.getElementById('statFacing').textContent = `${state.player.facing} (${f.arrow})`;

    const stanceEl = document.getElementById('statStance');
    if (stanceEl) {
        if (p.isDead) {
            stanceEl.className = 'font-bold text-rose-500 mt-0.5 truncate';
            stanceEl.textContent = 'Dead';
        } else if (p.isUnconscious) {
            stanceEl.className = 'font-bold text-purple-400 mt-0.5 truncate';
            stanceEl.textContent = 'Unconscious';
        } else if (p.isStunned) {
            stanceEl.className = 'font-bold text-amber-400 mt-0.5 truncate';
            stanceEl.textContent = 'Stunned';
        } else if (aodActive) {
            stanceEl.className = 'font-bold text-sky-300 mt-0.5 truncate';
            stanceEl.textContent = 'All-Out Def';
        } else {
            stanceEl.className = 'font-bold text-emerald-400 mt-0.5 truncate';
            stanceEl.textContent = 'Normal';
        }
    }

    const keySLabelEl = document.getElementById('keySLabel');
    if (keySLabelEl) {
        const enemyVisible = hasVisibleLivingEnemy();
        keySLabelEl.textContent = enemyVisible ? 'DEFEND' : 'WAIT';
        keySLabelEl.className = enemyVisible ? 'text-[9px] text-sky-300 font-bold mt-0.5' : 'text-[9px] text-slate-400 mt-0.5';
    }

    const underCell = getCell(state.player.col, state.player.row);
    if (underCell) {
        const mpText = underCell.type.moveCost > 1 ? `${underCell.type.moveCost} MP` : '1 MP';
        const itemCount = underCell.items ? underCell.items.length : 0;
        const lootTag = itemCount > 0 ? ` • ${itemCount} item(s)` : '';
        const discTag = underCell.discovery ? ` • ${underCell.discovery.name}` : '';
        document.getElementById('statTerrain').textContent = `${underCell.type.name} (${mpText})${lootTag}${discTag}`;
    }

    const visibleInhabitants = state.inhabitants.filter(ent => {
        if (!isLivingInhabitant(ent)) return false;
        const cell = getCell(ent.col, ent.row);
        return cell && ((DEBUG_MODE && state.revealAll) || cell.visible);
    });

    document.getElementById('statVisibleCount').textContent = `${visibleInhabitants.length} visible`;
    const listEl = document.getElementById('visibleEntitiesList');

    if (visibleInhabitants.length === 0) {
        listEl.innerHTML = `<div class="italic text-slate-500">No creatures within light radius.</div>`;
    } else {
        listEl.innerHTML = visibleInhabitants
            .sort((a, b) =>
                offsetDistance(state.player.col, state.player.row, a.col, a.row) -
                offsetDistance(state.player.col, state.player.row, b.col, b.row)
            )
            .map(ent => {
                const dist = offsetDistance(state.player.col, state.player.row, ent.col, ent.row);
                const statusTag = ent.isStunned
                    ? `<span class="text-purple-400 font-semibold">STUNNED</span>`
                    : (ent.alerted
                        ? `<span class="text-rose-400 font-semibold">HOSTILE</span>`
                        : `<span class="text-slate-400">Unaware</span>`);
                return `
                    <div class="flex items-center justify-between bg-[#0c0f14] border border-[#1a202c] rounded px-2 py-1">
                        <div class="truncate">
                            <span style="color:${ent.color}" class="font-bold mr-1">${ent.glyph}</span>
                            <span class="text-slate-200 font-medium">${ent.name}</span>
                            <span class="text-slate-500 ml-1">(${dist} yd)</span>
                        </div>
                        <div class="shrink-0 flex items-center gap-2">
                            <span>HP ${ent.hp}/${ent.maxHp}</span>
                            ${statusTag}
                        </div>
                    </div>
                `;
            })
            .join('');
    }
}

function flashKeycap(buttonId) {
    const btn = document.getElementById(buttonId);
    if (!btn) return;
    btn.classList.add('pressed');
    setTimeout(() => btn.classList.remove('pressed'), 120);
}

function toggleMinimap(forceState = null) {
    state.minimapOpen = forceState !== null ? forceState : !state.minimapOpen;
    const overlay = document.getElementById('minimapOverlay');
    if (state.minimapOpen) {
        overlay.classList.remove('hidden');
        renderMinimap();
    } else {
        overlay.classList.add('hidden');
        canvas.focus();
    }
}

function renderMinimap() {
    const mCanvas = document.getElementById('minimapCanvas');
    const mCtx = mCanvas.getContext('2d');
    const scale = 6;
    mCanvas.width = MAP_COLS * scale + scale;
    mCanvas.height = MAP_ROWS * scale;

    mCtx.fillStyle = '#05070a';
    mCtx.fillRect(0, 0, mCanvas.width, mCanvas.height);

    for (let r = 0; r < MAP_ROWS; r++) {
        const rowShift = (r & 1) ? scale * 0.5 : 0;
        for (let c = 0; c < MAP_COLS; c++) {
            const cell = state.grid[r][c];
            const isRevealed = (DEBUG_MODE && state.revealAll) || cell.explored;
            if (!isRevealed) continue;

            mCtx.fillStyle = cell.type.miniColor;
            if (!(DEBUG_MODE && state.revealAll) && !cell.visible) {
                mCtx.globalAlpha = 0.45;
            } else {
                mCtx.globalAlpha = 1.0;
            }
            mCtx.fillRect(c * scale + rowShift, r * scale, scale - 0.5, scale - 0.5);
        }
    }
    mCtx.globalAlpha = 1.0;

    for (const disc of state.discoveries) {
        const cell = getCell(disc.col, disc.row);
        if (cell && ((DEBUG_MODE && state.revealAll) || disc.discovered || cell.explored)) {
            const dx = disc.col * scale + ((disc.row & 1) ? scale * 0.5 : 0);
            mCtx.fillStyle = disc.color || '#f472b6';
            mCtx.fillRect(dx - 1, disc.row * scale - 1, scale + 2, scale + 2);
        }
    }

    for (const ent of state.inhabitants) {
        if (!isLivingInhabitant(ent)) continue;
        const cell = getCell(ent.col, ent.row);
        if (cell && ((DEBUG_MODE && state.revealAll) || cell.visible)) {
            const ex = ent.col * scale + ((ent.row & 1) ? scale * 0.5 : 0);
            mCtx.fillStyle = '#f43f5e';
            mCtx.fillRect(ex - 0.5, ent.row * scale - 0.5, scale + 1, scale + 1);
        }
    }

    if ((DEBUG_MODE && state.revealAll) || getCell(state.stairsUp.col, state.stairsUp.row)?.explored) {
        const sx = state.stairsUp.col * scale + ((state.stairsUp.row & 1) ? scale * 0.5 : 0);
        mCtx.fillStyle = '#38bdf8';
        mCtx.fillRect(sx - 1, state.stairsUp.row * scale - 1, scale + 2, scale + 2);
    }

    if ((DEBUG_MODE && state.revealAll) || getCell(state.stairsDown.col, state.stairsDown.row)?.explored) {
        const dx = state.stairsDown.col * scale + ((state.stairsDown.row & 1) ? scale * 0.5 : 0);
        mCtx.fillStyle = '#34d399';
        mCtx.fillRect(dx - 1, state.stairsDown.row * scale - 1, scale + 2, scale + 2);
    }

    const px = state.player.col * scale + ((state.player.row & 1) ? scale * 0.5 : 0);
    mCtx.fillStyle = state.player.isDead ? '#f43f5e' : '#fbbf24';
    mCtx.fillRect(px - 1.5, state.player.row * scale - 1.5, scale + 3, scale + 3);

    const foundOnLevel = state.discoveries.filter(d => d.discovered).length;
    document.getElementById('minimapStats').textContent =
        `${state.rooms.length} Chambers • ${state.caverns.length} Caverns • Discoveries: ${foundOnLevel}/${state.discoveries.length}`;
}

// =========================================================================
// 8. MAIN HTML5 CANVAS HEX RENDERER
// =========================================================================

const canvas = document.getElementById('hexCanvas');
const ctx = canvas.getContext('2d');

function resizeCanvas() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    canvas.width = rect.width * dpr;
    canvas.height = rect.height * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

window.addEventListener('resize', resizeCanvas);

function centerCameraOnPlayer(instant = false) {
    const pos = offsetToPixel(state.player.col, state.player.row, state.camera.hexSize);
    state.camera.targetX = pos.x;
    state.camera.targetY = pos.y;
    if (instant) {
        state.camera.x = pos.x;
        state.camera.y = pos.y;
    }
}

function tracePointyHex(cx, cy, size) {
    ctx.beginPath();
    for (let i = 0; i < 6; i++) {
        const angleRad = (Math.PI / 180) * (60 * i - 30);
        const vx = cx + size * Math.cos(angleRad);
        const vy = cy + size * Math.sin(angleRad);
        if (i === 0) ctx.moveTo(vx, vy);
        else ctx.lineTo(vx, vy);
    }
    ctx.closePath();
}

function render() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;

    state.camera.x += (state.camera.targetX - state.camera.x) * 0.18;
    state.camera.y += (state.camera.targetY - state.camera.y) * 0.18;

    if (state.bumpAnim.progress > 0) {
        state.bumpAnim.progress = Math.max(0, state.bumpAnim.progress - 0.12);
    }

    ctx.fillStyle = '#07090c';
    ctx.fillRect(0, 0, width, height);

    const size = state.camera.hexSize;
    const offsetX = width / 2 - state.camera.x;
    const offsetY = height / 2 - state.camera.y;

    const hexH = size * 1.5;
    const hexW = size * SQRT3;
    const minRow = Math.max(0, Math.floor((state.camera.y - height / 2) / hexH) - 2);
    const maxRow = Math.min(MAP_ROWS - 1, Math.ceil((state.camera.y + height / 2) / hexH) + 2);
    const minCol = Math.max(0, Math.floor((state.camera.x - width / 2) / hexW) - 2);
    const maxCol = Math.min(MAP_COLS - 1, Math.ceil((state.camera.x + width / 2) / hexW) + 2);

    for (let r = minRow; r <= maxRow; r++) {
        for (let c = minCol; c <= maxCol; c++) {
            const cell = state.grid[r][c];
            if (!cell) continue;
            const isShown = (DEBUG_MODE && state.revealAll) || cell.explored;
            if (!isShown) continue;

            const isLit = (DEBUG_MODE && state.revealAll) || cell.visible;
            const worldPos = offsetToPixel(c, r, size);
            const sx = worldPos.x + offsetX;
            const sy = worldPos.y + offsetY;

            tracePointyHex(sx, sy, size - 0.75);
            ctx.fillStyle = isLit ? cell.type.bgLit : cell.type.bgDim;
            ctx.fill();

            if (cell.visible && cell.lightDist <= state.player.lightRadius) {
                const falloff = Math.max(0.08, 1 - cell.lightDist / (state.player.lightRadius + 1));
                ctx.fillStyle = `rgba(245, 158, 11, ${(falloff * 0.14).toFixed(3)})`;
                ctx.fill();
            }

            ctx.lineWidth = isLit ? 1.1 : 0.75;
            ctx.strokeStyle = isLit
                ? (cell.type.strokeLit || '#263042')
                : (cell.type.strokeDim || '#131822');
            ctx.stroke();

            if (!cell.type.walkable && cell.type.id !== 'DOOR_CLOSED') {
                tracePointyHex(sx, sy, size - 3.2);
                ctx.strokeStyle = isLit ? 'rgba(148, 163, 184, 0.25)' : 'rgba(71, 85, 105, 0.16)';
                ctx.lineWidth = 1;
                ctx.stroke();
            }

            if (cell.discovery) {
                tracePointyHex(sx, sy, size - 2.2);
                ctx.strokeStyle = isLit ? cell.discovery.color : 'rgba(148, 163, 184, 0.4)';
                ctx.lineWidth = isLit ? 1.8 : 1.1;
                ctx.stroke();
            }

            if (state.awaitingDoorDirection &&
                offsetDistance(state.player.col, state.player.row, c, r) === 1 &&
                (cell.type.id === 'DOOR_CLOSED' || cell.type.id === 'DOOR_OPEN')) {
                tracePointyHex(sx, sy, size - 2);
                ctx.strokeStyle = '#fbbf24';
                ctx.lineWidth = 2;
                ctx.stroke();
            }

            const isPlayerHere = (c === state.player.col && r === state.player.row);
            const inhabitantHere = isLit ? getInhabitantAt(c, r) : null;
            const topGroundItem = (cell.items && cell.items.length > 0) ? cell.items[cell.items.length - 1] : null;

            if (!isPlayerHere && inhabitantHere) {
                tracePointyHex(sx, sy, size - 2.2);
                ctx.strokeStyle = inhabitantHere.alerted
                    ? 'rgba(244, 63, 94, 0.65)'
                    : 'rgba(148, 163, 184, 0.35)';
                ctx.lineWidth = 1.4;
                ctx.stroke();

                ctx.font = `700 ${Math.floor(size * 0.70)}px "Fira Code", monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = inhabitantHere.color;
                ctx.fillText(inhabitantHere.glyph, sx, sy + 1);
            } else if (!isPlayerHere && topGroundItem) {
                ctx.font = `700 ${Math.floor(size * 0.68)}px "Fira Code", monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = isLit ? topGroundItem.color : '#475569';
                ctx.fillText(topGroundItem.glyph, sx, sy + 1);
            } else if (!isPlayerHere && cell.discovery) {
                ctx.font = `700 ${Math.floor(size * 0.70)}px "Fira Code", monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = isLit ? cell.discovery.color : '#64748b';
                ctx.fillText(cell.discovery.glyph, sx, sy + 1);
            } else if (!isPlayerHere) {
                const isFloorDot = cell.type.id === 'FLOOR' || cell.type.id === 'CAVERN_FLOOR';
                ctx.font = `${isFloorDot ? '500' : '700'} ${Math.floor(size * 0.62)}px "Fira Code", monospace`;
                ctx.textAlign = 'center';
                ctx.textBaseline = 'middle';
                ctx.fillStyle = isLit
                    ? (cell.locked ? '#f43f5e' : cell.type.color)
                    : '#334155';
                ctx.fillText(cell.type.glyph, sx, sy + 1);
            }
        }
    }

    if (state.lookMode && inBounds(state.lookCursor.col, state.lookCursor.row)) {
        const lPos = offsetToPixel(state.lookCursor.col, state.lookCursor.row, size);
        tracePointyHex(lPos.x + offsetX, lPos.y + offsetY, size - 1.2);
        ctx.fillStyle = 'rgba(56, 189, 248, 0.16)';
        ctx.fill();
        ctx.strokeStyle = '#38bdf8';
        ctx.lineWidth = 2.4;
        ctx.stroke();
    }

    if (state.hoveredHex && inBounds(state.hoveredHex.col, state.hoveredHex.row)) {
        const hCell = getCell(state.hoveredHex.col, state.hoveredHex.row);
        if (hCell && ((DEBUG_MODE && state.revealAll) || hCell.explored)) {
            const hPos = offsetToPixel(hCell.col, hCell.row, size);
            tracePointyHex(hPos.x + offsetX, hPos.y + offsetY, size - 1.5);
            ctx.strokeStyle = 'rgba(251, 191, 36, 0.75)';
            ctx.lineWidth = 2;
            ctx.stroke();
        }
    }

    const pWorld = offsetToPixel(state.player.col, state.player.row, size);
    const bumpFactor = Math.sin(state.bumpAnim.progress * Math.PI);
    const px = pWorld.x + offsetX + state.bumpAnim.dx * bumpFactor;
    const py = pWorld.y + offsetY + state.bumpAnim.dy * bumpFactor;

    const isCriticalHp = state.player.hp <= 0;
    tracePointyHex(px, py, size - 1.5);
    if (state.player.isDead) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.28)';
        ctx.strokeStyle = '#f43f5e';
    } else if (state.player.isUnconscious) {
        ctx.fillStyle = 'rgba(168, 85, 247, 0.24)';
        ctx.strokeStyle = '#c084fc';
    } else if (isCriticalHp) {
        ctx.fillStyle = 'rgba(244, 63, 94, 0.22)';
        ctx.strokeStyle = '#fb7185';
    } else {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.18)';
        ctx.strokeStyle = '#f59e0b';
    }
    ctx.fill();
    ctx.lineWidth = 1.8;
    ctx.stroke();

    if (!state.player.isDead) {
        const facingDir = HEX_DIRECTIONS[state.player.facing];
        if (facingDir) {
            const fx = px + Math.cos(facingDir.angle) * (size * 0.68);
            const fy = py + Math.sin(facingDir.angle) * (size * 0.68);
            ctx.beginPath();
            ctx.arc(fx, fy, Math.max(2.5, size * 0.1), 0, Math.PI * 2);
            ctx.fillStyle = isCriticalHp ? '#fb7185' : '#fbbf24';
            ctx.fill();
        }
    }

    ctx.font = `700 ${Math.floor(size * 0.74)}px "Fira Code", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = state.player.isDead
        ? '#f43f5e'
        : (state.player.isUnconscious ? '#c084fc' : (isCriticalHp ? '#fda4af' : '#fbbf24'));
    ctx.fillText(state.player.isDead ? '%' : '@', px, py + 1);

    requestAnimationFrame(render);
}

// =========================================================================
// 9. INPUT HANDLING (KEYBOARD VIA KEYMAP.JS, MOUSE & SIDEBAR ROSE)
// =========================================================================

window.addEventListener('keydown', (e) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;

    const key = e.key.toLowerCase();

    if (state.player.isDead) {
        if (e.key === 'Enter' || key === 'r') {
            e.preventDefault();
            restartNewDelver();
        }
        return;
    }

    // Handle Discovery Reveal Popup shortcuts
    if (state.discoveryToastOpen) {
        if (e.key === KEYMAP.CANCEL || e.key === 'Enter' || e.code === 'Space') {
            e.preventDefault();
            closeDiscoveryModal();
            return;
        }
        if (key === KEYMAP.CHARACTER_SHEET) {
            e.preventDefault();
            closeDiscoveryModal();
            state.characterSheetTab = 'SHEET';
            toggleCharacterSheetModal(true);
            return;
        }
        return;
    }

    const isPickupKey =
        key === KEYMAP.PICKUP[0] || (e.key === KEYMAP.PICKUP[1] && !e.shiftKey);

    if (state.pickupOpen) {
        e.preventDefault();
        if (e.key === KEYMAP.CANCEL || isPickupKey) {
            togglePickupModal(false);
            return;
        }
        if (e.key === KEYMAP.PICKUP_ALL_MODAL) {
            pickupGroundItems();
            togglePickupModal(false);
            return;
        }
        const idx = key.charCodeAt(0) - 97;
        const cell = getCell(state.player.col, state.player.row);
        const groundItems = cell && cell.items ? cell.items : [];
        if (idx >= 0 && idx < groundItems.length) {
            pickupGroundItems(groundItems[idx].uid);
        }
        return;
    }

    if (e.key === KEYMAP.CANCEL) {
        if (state.characterSheetOpen) {
            toggleCharacterSheetModal(false);
            return;
        }
        if (state.inventoryOpen) {
            toggleInventoryModal(false);
            return;
        }
        if (state.quaffOpen) {
            toggleQuaffModal(false);
            return;
        }
        if (state.eatOpen) {
            toggleEatModal(false);
            return;
        }
        if (state.minimapOpen) {
            toggleMinimap(false);
            return;
        }
        if (state.lookMode) {
            toggleLookMode(false);
            return;
        }
        if (state.awaitingDoorDirection) {
            state.awaitingDoorDirection = false;
            hidePromptBanner();
            logMessage('Cancelled door action.', 'normal');
            return;
        }
    }

    // 'c' Command: Open / Close GURPS 4e Character Sheet
    if (key === KEYMAP.CHARACTER_SHEET) {
        e.preventDefault();
        if (!state.characterSheetOpen) {
            state.characterSheetTab = 'SHEET';
        }
        toggleCharacterSheetModal();
        return;
    }

    // Keyboard tab switching [1], [2], [3] inside Character Sheet
    if (state.characterSheetOpen) {
        if (e.key === '1') {
            e.preventDefault();
            state.characterSheetTab = 'SHEET';
            renderCharacterSheetModal();
        } else if (e.key === '2') {
            e.preventDefault();
            state.characterSheetTab = 'ADVANCE';
            renderCharacterSheetModal();
        } else if (e.key === '3') {
            e.preventDefault();
            state.characterSheetTab = 'JOURNAL';
            renderCharacterSheetModal();
        }
        return;
    }

    if (isPickupKey) {
        e.preventDefault();
        const cell = getCell(state.player.col, state.player.row);
        const groundItems = cell && cell.items ? cell.items : [];
        if (groundItems.length === 1) {
            pickupGroundItems(groundItems[0].uid);
        } else {
            togglePickupModal();
        }
        return;
    }

    if (state.quaffOpen) {
        e.preventDefault();
        if (key === KEYMAP.QUAFF) {
            toggleQuaffModal(false);
            return;
        }
        const idx = key.charCodeAt(0) - 97;
        const potions = getPotionsInInventory();
        if (idx >= 0 && idx < potions.length) {
            quaffPotionByUid(potions[idx].uid);
        }
        return;
    }

    if (state.eatOpen) {
        e.preventDefault();
        if (e.key === KEYMAP.EAT_SHIFT_KEY && e.shiftKey) {
            toggleEatModal(false);
            return;
        }
        const idx = key.charCodeAt(0) - 97;
        const foods = getFoodInInventory();
        if (idx >= 0 && idx < foods.length) {
            eatFoodByUid(foods[idx].uid);
        }
        return;
    }

    if (key === KEYMAP.INVENTORY) {
        e.preventDefault();
        toggleInventoryModal();
        return;
    }
    if (state.inventoryOpen) return;

    if (key === KEYMAP.QUAFF) {
        e.preventDefault();
        toggleQuaffModal();
        return;
    }

    if (e.key === KEYMAP.EAT_SHIFT_KEY && e.shiftKey) {
        e.preventDefault();
        toggleEatModal();
        return;
    }

    if (key === KEYMAP.REST) {
        e.preventDefault();
        handleRest();
        return;
    }

    if (key === KEYMAP.LOOK) {
        e.preventDefault();
        toggleLookMode();
        return;
    }

    if (key === KEYMAP.MINIMAP) {
        e.preventDefault();
        toggleMinimap();
        return;
    }

    if (key === KEYMAP.REVEAL_DEBUG) {
        if (!DEBUG_MODE) return;
        e.preventDefault();
        state.revealAll = !state.revealAll;
        logMessage(
            state.revealAll
                ? '[DEBUG] Map reveal ENABLED (all 80×80 tiles visible).'
                : '[DEBUG] Map reveal DISABLED (torchlight & fog-of-war active).',
            'system'
        );
        if (state.minimapOpen) renderMinimap();
        return;
    }

    if (state.minimapOpen) return;

    if (key === KEYMAP.DOOR) {
        e.preventDefault();
        initiateDoorInteraction();
        return;
    }

    if (e.key === KEYMAP.STAIRS_UP) {
        e.preventDefault();
        handleUseStairs('UP');
        return;
    }
    if (e.key === KEYMAP.STAIRS_DOWN) {
        e.preventDefault();
        handleUseStairs('DOWN');
        return;
    }
    if (e.key === KEYMAP.STAIRS_USE) {
        e.preventDefault();
        handleUseStairs(null);
        return;
    }

    if (KEY_TO_DIR[key]) {
        e.preventDefault();
        flashKeycap(`key-${key.toUpperCase()}`);
        handleMove(KEY_TO_DIR[key]);
        return;
    }

    if (key === KEYMAP.WAIT_KEY) {
        e.preventDefault();
        flashKeycap('key-S');
        handleWaitOrDefend();
        return;
    }

    if (e.code === KEYMAP.WAIT_CODE) {
        e.preventDefault();
        flashKeycap('key-S');
        handleDoNothingWait();
        return;
    }

    if (KEYMAP.ZOOM_IN.includes(e.key)) {
        state.camera.hexSize = Math.min(44, state.camera.hexSize + 3);
        centerCameraOnPlayer(false);
    } else if (KEYMAP.ZOOM_OUT.includes(e.key)) {
        state.camera.hexSize = Math.max(14, state.camera.hexSize - 3);
        centerCameraOnPlayer(false);
    }
});

document.querySelectorAll('.hex-key[data-dir]').forEach(btn => {
    btn.addEventListener('click', () => {
        const dir = btn.getAttribute('data-dir');
        if (dir === 'WAIT') handleWaitOrDefend();
        else handleMove(dir);
        canvas.focus();
    });
});

document.getElementById('btnOpenDoor').addEventListener('click', () => {
    initiateDoorInteraction();
    canvas.focus();
});

document.getElementById('btnPickupLoot').addEventListener('click', () => {
    const cell = getCell(state.player.col, state.player.row);
    const groundItems = cell && cell.items ? cell.items : [];
    if (groundItems.length === 1) {
        pickupGroundItems(groundItems[0].uid);
    } else {
        togglePickupModal();
    }
});

document.getElementById('btnQuaffSidebar').addEventListener('click', () => toggleQuaffModal());
document.getElementById('btnEatSidebar').addEventListener('click', () => toggleEatModal());
document.getElementById('btnRestSidebar').addEventListener('click', () => {
    handleRest();
    canvas.focus();
});
document.getElementById('btnUseStairs').addEventListener('click', () => {
    handleUseStairs(null);
    canvas.focus();
});

document.getElementById('btnZoomOut').addEventListener('click', () => {
    state.camera.hexSize = Math.max(14, state.camera.hexSize - 3);
    centerCameraOnPlayer(false);
    canvas.focus();
});
document.getElementById('btnZoomIn').addEventListener('click', () => {
    state.camera.hexSize = Math.min(44, state.camera.hexSize + 3);
    centerCameraOnPlayer(false);
    canvas.focus();
});
document.getElementById('btnLookMode').addEventListener('click', () => {
    toggleLookMode();
    canvas.focus();
});
document.getElementById('btnInventory').addEventListener('click', () => toggleInventoryModal());
document.getElementById('btnQuaffTop').addEventListener('click', () => toggleQuaffModal());
document.getElementById('btnMinimap').addEventListener('click', () => toggleMinimap());
document.getElementById('btnCloseMinimap').addEventListener('click', () => toggleMinimap(false));
document.getElementById('btnCloseInventory').addEventListener('click', () => toggleInventoryModal(false));
document.getElementById('btnCloseQuaff').addEventListener('click', () => toggleQuaffModal(false));
document.getElementById('btnCloseEat').addEventListener('click', () => toggleEatModal(false));
document.getElementById('btnClosePickup').addEventListener('click', () => togglePickupModal(false));
document.getElementById('btnPickupAll').addEventListener('click', () => pickupGroundItems());
document.getElementById('btnPickupModalAll').addEventListener('click', () => {
    pickupGroundItems();
    togglePickupModal(false);
});
document.getElementById('btnNewMap').addEventListener('click', () => {
    if (state.player.isDead) {
        restartNewDelver();
        return;
    }
    generateDungeon80x80();
    logMessage('Regenerated 80×80 dungeon level.', 'system');
    canvas.focus();
});
document.getElementById('btnClearLog').addEventListener('click', () => {
    actionLogEl.innerHTML = '';
    canvas.focus();
});
document.getElementById('btnReveal').addEventListener('click', () => {
    if (!DEBUG_MODE) return;
    state.revealAll = !state.revealAll;
    if (state.minimapOpen) renderMinimap();
    canvas.focus();
});
document.getElementById('btnMinimapReveal').addEventListener('click', () => {
    if (!DEBUG_MODE) return;
    state.revealAll = !state.revealAll;
    renderMinimap();
});

canvas.addEventListener('mousemove', (e) => {
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const worldX = mx - rect.width / 2 + state.camera.x;
    const worldY = my - rect.height / 2 + state.camera.y;
    const hovered = pixelToOffset(worldX, worldY, state.camera.hexSize);
    state.hoveredHex = inBounds(hovered.col, hovered.row) ? hovered : null;

    if (state.hoveredHex) {
        const info = describeHexAt(hovered.col, hovered.row);
        document.getElementById('hoverCoords').textContent = info.coords;
        document.getElementById('hoverDesc').textContent = info.summary;
    }
});

canvas.addEventListener('click', (e) => {
    if (state.player.isDead) return;
    canvas.focus();
    const rect = canvas.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const worldX = mx - rect.width / 2 + state.camera.x;
    const worldY = my - rect.height / 2 + state.camera.y;
    const clicked = pixelToOffset(worldX, worldY, state.camera.hexSize);
    if (!inBounds(clicked.col, clicked.row)) return;

    if (state.lookMode) {
        state.lookCursor = { col: clicked.col, row: clicked.row };
        const worldPos = offsetToPixel(clicked.col, clicked.row, state.camera.hexSize);
        state.camera.targetX = worldPos.x;
        state.camera.targetY = worldPos.y;
        updateLookPanel();
        return;
    }

    if (clicked.col === state.player.col && clicked.row === state.player.row) {
        const cell = getCell(clicked.col, clicked.row);
        if (cell && (cell.type.id === 'STAIRS_DOWN' || cell.type.id === 'STAIRS_UP')) {
            handleUseStairs(null);
        } else {
            handleWaitOrDefend();
        }
        return;
    }

    for (const dirKey of Object.keys(HEX_DIRECTIONS)) {
        const nb = getNeighborOffset(state.player.col, state.player.row, dirKey);
        if (nb.col === clicked.col && nb.row === clicked.row) {
            flashKeycap(`key-${HEX_DIRECTIONS[dirKey].key}`);
            handleMove(dirKey);
            return;
        }
    }
});

canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.deltaY < 0) {
        state.camera.hexSize = Math.min(44, state.camera.hexSize + 2);
    } else {
        state.camera.hexSize = Math.max(14, state.camera.hexSize - 2);
    }
    centerCameraOnPlayer(false);
}, { passive: false });

document.getElementById('minimapCanvas').addEventListener('click', (e) => {
    const mCanvas = e.currentTarget;
    const rect = mCanvas.getBoundingClientRect();
    const scale = 6;
    const col = Math.floor(((e.clientX - rect.left) / rect.width) * mCanvas.width / scale);
    const row = Math.floor(((e.clientY - rect.top) / rect.height) * mCanvas.height / scale);
    if (inBounds(col, row)) {
        const pos = offsetToPixel(col, row, state.camera.hexSize);
        state.camera.targetX = pos.x;
        state.camera.targetY = pos.y;
        toggleMinimap(false);
    }
});

function initGame() {
    const verEl = document.getElementById('hudVersion');
    if (verEl) verEl.textContent = APP_VERSION;

    if (DEBUG_MODE) {
        document.getElementById('debugBadge').classList.remove('hidden');
        document.getElementById('btnReveal').classList.remove('hidden');
        document.getElementById('btnMinimapReveal').classList.remove('hidden');
    }

    ensureCharacterToolbarButton();

    const resizeObserver = new ResizeObserver(() => {
        resizeCanvas();
        centerCameraOnPlayer(true);
    });
    resizeObserver.observe(canvas.parentElement);

    resizeCanvas();

    state.player.equippedWeapon = createItemInstance('broadsword');
    state.player.equippedArmor = createItemInstance('leather_jerkin');
    state.player.equippedOffhand = createItemInstance('torch');
    addItemToInventory(createItemInstance('food_ration'));
    addItemToInventory(createItemInstance('healing_draught'));
    recalculatePlayerStats();

    generateDungeon80x80();
    logMessage(`Generated 80×80 dungeon with ${state.inhabitants.length} inhabitants.`, 'system');
    logMessage(`Press [C] Character to inspect your ${computeCharacterPointBreakdown(state.player).grandTotal}-pt GURPS 4e Character Sheet (Skills, Advantages & Disadvantages).`, 'normal');
    canvas.focus();
    render();
}

if (document.readyState === 'complete') {
    initGame();
} else {
    window.addEventListener('load', initGame);
}
