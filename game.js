// game.js

import { TILE_TYPES } from './tiles.js';
import { HEX_DIRECTIONS, KEY_TO_DIR, KEYMAP } from './keymap.js';
import { DungeonGenerator } from './dungen.js';
import { INHABITANT_ARCHETYPES } from './inhabitant_archetypes.js';
import { ITEM_TEMPLATES, isStackableItem, createItemInstance } from './item_templates.js';
import {
    evaluateGurpsRoll,
    getVitalCondition,
    ensureCombatFields,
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
        weaponSkill: 12,
        shieldSkill: 8,
        activeWeaponSkillName: 'Broadsword',
        weaponName: 'Broadsword',
        basicSpeed: 5.75,
        basicMove: 5,
        dodge: 8,
        parry: 9,
        parryUnbalanced: false,
        block: 0,
        dodgesThisTurn: 0,
        parriesThisTurn: 0,
        blocksThisTurn: 0,
        attackedWithUnbalanced: false,
        movePointsRemaining: 5,
        equippedWeapon: null,
        equippedArmor: null,
        equippedOffhand: null,
        inventory: [],
        hunger: 1000,
        maxHunger: 1000,
        lightSourceName: 'Torch',
        lightRadius: 3,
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
    elapsedSeconds: 0,
    dungeonLevel: 1,
    revealAll: false,
    minimapOpen: false,
    inventoryOpen: false,
    characterSheetOpen: false,
    characterSheetTab: 'SHEET',
    discoveryToastOpen: false,
    quaffOpen: false,
    eatOpen: false,
    pickupOpen: false,
    deathModalShown: false,
    selectedItemUid: null,
    selectedItemSource: null,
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
            existing.qty = (