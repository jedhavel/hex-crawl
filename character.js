// character.js
/**
 * GURPS 4th Edition Character Sheet, Skills, Advantages & Disadvantages Module
 * ----------------------------------------------------------------------------
 * Models a tabletop-accurate GURPS 4e Dungeon Delver:
 *  - Primary Attributes: ST, DX, IQ, HT
 *  - Secondary Characteristics: HP, Will, Per, FP, Basic Lift, Basic Speed, Basic Move, Thrust/Swing
 *  - Advantages & Perks (with mechanical hooks for Combat, Active Defenses, FOV, Rest & Danger Sense)
 *  - Disadvantages (with self-control numbers & buy-off costs)
 *  - Skills (GURPS 4e B170 E/A/H point cost progression, relative levels & direct item skill properties)
 */

export const THRUST_SWING_TABLE = {
    8:  { thr: '1d-3', sw: '1d-2' },
    9:  { thr: '1d-2', sw: '1d-1' },
    10: { thr: '1d-2', sw: '1d' },
    11: { thr: '1d-1', sw: '1d+1' },
    12: { thr: '1d-1', sw: '1d+2' },
    13: { thr: '1d',   sw: '2d-1' },
    14: { thr: '1d',   sw: '2d' },
    15: { thr: '1d+1', sw: '2d+1' },
    16: { thr: '1d+1', sw: '2d+2' },
    17: { thr: '1d+2', sw: '3d-1' },
    18: { thr: '1d+2', sw: '3d' }
};

export function getBaseDamageForSt(st) {
    const clamped = Math.max(8, Math.min(18, Math.round(st)));
    return THRUST_SWING_TABLE[clamped] || { thr: '1d-1', sw: '1d+1' };
}

/**
 * GURPS 4e Skill Cost Table (Basic Set, p. 170)
 * Difficulty: 'E' (Easy), 'A' (Average), 'H' (Hard), 'VH' (Very Hard)
 */
export function computeSkillRelativeOffset(difficulty, points) {
    if (points <= 0) {
        // Default offsets when 0 points invested
        const defaults = { E: -4, A: -5, H: -6, VH: -7 };
        return defaults[difficulty] ?? -5;
    }
    const baseAtOnePt = { E: 0, A: -1, H: -2, VH: -3 }[difficulty] ?? -1;
    if (points === 1) return baseAtOnePt;
    if (points < 4) return baseAtOnePt + 1; // 2-3 pts
    const extraLevels = Math.floor((points - 4) / 4);
    return baseAtOnePt + 2 + extraLevels;
}

/** Cost in CP to raise a skill by +1 full level from its current invested points */
export function getNextSkillLevelCost(currentPoints) {
    if (currentPoints <= 0) return 1;
    if (currentPoints === 1) return 1; // 1 -> 2 pts
    if (currentPoints < 4) return 4 - currentPoints; // 2 -> 4 pts (costs 2 CP)
    return 4; // 4 -> 8 -> 12... (+4 CP per +1 level)
}

export const STARTING_ADVANTAGES = [
    {
        id: 'torch_bearer',
        name: 'Off-Hand Torch Training',
        points: 1,
        kind: 'PERK',
        ref: 'DF1',
        summary: 'Perk: Wield a torch or lantern in your off-hand without interfering with weapon balance.'
    }
];

export const PURCHASABLE_ADVANTAGES = [
    {
        id: 'danger_sense',
        name: 'Danger Sense',
        points: 15,
        kind: 'ADVANTAGE',
        ref: 'B57',
        summary: 'Subconsciously roll vs. Per to sense hidden dungeon anomalies or lurking ambushes nearby.'
    },
    {
        id: 'high_pain_threshold',
        name: 'High Pain Threshold',
        points: 10,
        kind: 'ADVANTAGE',
        ref: 'B59',
        summary: 'Never suffer Shock penalties from injury; +3 on HT rolls to resist Major Wound knockdown and stunning.'
    },
    {
        id: 'fit',
        name: 'Fit',
        points: 5,
        kind: 'ADVANTAGE',
        ref: 'B55',
        summary: '+1 to all HT rolls to stay conscious or avoid death; recover FP twice as fast while resting.'
    },
    {
        id: 'combat_reflexes',
        name: 'Combat Reflexes',
        points: 15,
        kind: 'ADVANTAGE',
        ref: 'B43',
        summary: '+1 to all Active Defenses (Dodge, Parry, and Block) and +6 on rolls to wake up or recover from stun.'
    },
    {
        id: 'hard_to_kill_2',
        name: 'Hard to Kill 2',
        points: 4,
        kind: 'ADVANTAGE',
        ref: 'B58',
        summary: '+2 to all HT Death Checks at -1×HP through -4×HP.'
    },
    {
        id: 'night_vision_2',
        name: 'Night Vision 2',
        points: 2,
        kind: 'ADVANTAGE',
        ref: 'B71',
        summary: 'Eyes pierce subterranean gloom (+1 yard effective light radius when holding any light source).'
    },
    {
        id: 'fearlessness_2',
        name: 'Fearlessness 2',
        points: 4,
        kind: 'ADVANTAGE',
        ref: 'B55',
        summary: '+2 to Will against subterranean terror and intimidation.'
    }
];

export const STARTING_DISADVANTAGES = [];

/**
 * Not currently used. Will be used once we make a character creation process.
 */
export const PURCHASABLE_DISADVANTAGES = [
    {
        id: 'greed',
        name: 'Greed',
        selfControl: '12',
        points: -15,
        ref: 'B137',
        summary: 'Relic-hunger drives you deeper into the vaults; gold and trophies call to your pack.'
    },
    {
        id: 'curious',
        name: 'Curious',
        selfControl: '12',
        points: -5,
        ref: 'B129',
        summary: 'Compelled to examine strange dungeon murals, cairns, and sealed chambers.'
    },
    {
        id: 'overconfidence',
        name: 'Overconfidence',
        selfControl: '12',
        points: -5,
        ref: 'B148',
        summary: 'Convinced your steel and wits are a match for whatever lurks on the next depth.'
    }
];

export const STARTING_SKILLS = [
    {
        id: 'broadsword',
        name: 'Broadsword',
        attr: 'DX',
        difficulty: 'A',
        points: 1,
        category: 'Combat',
        desc: 'Balanced one-handed blades (Broadsword, Fine Steel Saber).'
    },
    {
        id: 'shortsword',
        name: 'Shortsword',
        attr: 'DX',
        difficulty: 'A',
        points: 0,
        category: 'Combat',
        desc: 'Light close-quarters blades (Rusty Shortsword).'
    },
    {
        id: 'axe_mace',
        name: 'Axe/Mace',
        attr: 'DX',
        difficulty: 'A',
        points: 0,
        category: 'Combat',
        desc: 'Hafted chopping and crushing weapons (Orcish Cleaver Axe, Warhammer).'
    },
    {
        id: 'spear',
        name: 'Spear',
        attr: 'DX',
        difficulty: 'A',
        points: 0,
        category: 'Combat',
        desc: 'Thrusting polearms and hafted points (Short Spear).'
    },
    {
        id: 'shield',
        name: 'Shield',
        attr: 'DX',
        difficulty: 'E',
        points: 0,
        category: 'Combat',
        desc: 'Active Shield Block defense (3 + ½ Shield + DB) with bucklers, round shields, and heaters.'
    },
    {
        id: 'brawling',
        name: 'Brawling',
        attr: 'DX',
        difficulty: 'E',
        points: 1,
        category: 'Combat',
        desc: 'Unarmed strikes, pommel smashes, and close-quarters parries.'
    },
    {
        id: 'fast_draw',
        name: 'Fast-Draw (Quick-Draw)',
        attr: 'DX',
        difficulty: 'E',
        points: 0,
        category: 'Combat',
        desc: 'Roll vs. skill when swapping weapons or shields to ready them instantly (0 energy) instead of spending a 1s Ready maneuver.'
    },
    {
        id: 'stealth',
        name: 'Stealth',
        attr: 'DX',
        difficulty: 'A',
        points: 0,
        category: 'Exploration',
        desc: 'Moving quietly through corridors; reduces unaware monster detection distance.'
    },
    {
        id: 'lockpicking',
        name: 'Lockpicking',
        attr: 'IQ',
        difficulty: 'A',
        points: 0,
        category: 'Exploration',
        desc: 'Allows 3d6 skill attempts to pick locked iron-bound dungeon doors.'
    },
    {
        id: 'observation',
        name: 'Observation',
        attr: 'Per',
        difficulty: 'A',
        points: 0,
        category: 'Exploration',
        desc: 'Spotting tactical hazards, enemy readiness, and hidden architectural details.'
    },
    {
        id: 'survival_underground',
        name: 'Survival (Subterranean)',
        attr: 'Per',
        difficulty: 'A',
        points: 0,
        category: 'Survival',
        desc: 'Underground air, water, and ration discipline.'
    },
    {
        id: 'first_aid',
        name: 'First Aid',
        attr: 'IQ',
        difficulty: 'E',
        points: 0,
        category: 'Survival',
        desc: 'Binding wounds and maximizing recovery from tonics and rest.'
    },
    {
        id: 'cartography',
        name: 'Cartography',
        attr: 'IQ',
        difficulty: 'A',
        points: 0,
        category: 'Lore',
        desc: 'Surveying subterranean layouts and deciphering old treasure maps.'
    },
    {
        id: 'architecture',
        name: 'Architecture',
        attr: 'IQ',
        difficulty: 'A',
        points: 0,
        category: 'Lore',
        desc: 'Reading worked masonry, vault load-pillars, and ancient stonework.'
    }
];

/** Reads governing GURPS skill ID & item quality bonus directly from the weapon item */
export function resolveWeaponSkillMapping(weapon) {
    if (!weapon) {
        return { skillId: 'brawling', qualityBonus: 0 };
    }
    return {
        skillId: weapon.skillId || 'broadsword',
        qualityBonus: typeof weapon.skillBonus === 'number' ? weapon.skillBonus : 0
    };
}

export function createInitialCharacterTraits() {
    return {
        advantages: STARTING_ADVANTAGES.map(a => ({ ...a })),
        disadvantages: STARTING_DISADVANTAGES.map(d => ({ ...d })),
        skills: STARTING_SKILLS.map(s => ({ ...s }))
    };
}

export function hasAdvantage(player, advantageId) {
    return Boolean(
        player &&
        Array.isArray(player.advantages) &&
        player.advantages.some(a => a.id === advantageId)
    );
}

export function hasDisadvantage(player, disadvantageId) {
    return Boolean(
        player &&
        Array.isArray(player.disadvantages) &&
        player.disadvantages.some(d => d.id === disadvantageId)
    );
}

export function getControllingAttributeValue(player, attrName) {
    switch (attrName) {
        case 'ST': return player.st;
        case 'DX': return player.dx;
        case 'IQ': return player.iq;
        case 'HT': return player.ht;
        case 'Will': return player.will ?? player.iq;
        case 'Per': return player.per ?? player.iq;
        default: return player.iq;
    }
}

export function getSkillEffectiveLevel(player, skillId) {
    if (!player || !Array.isArray(player.skills)) return 10;
    const sk = player.skills.find(s => s.id === skillId);
    if (!sk) return 10;
    const baseAttr = getControllingAttributeValue(player, sk.attr);
    const offset = computeSkillRelativeOffset(sk.difficulty, sk.points);
    return baseAttr + offset;
}

export function formatSkillRelativeLabel(skill) {
    const offset = computeSkillRelativeOffset(skill.difficulty, skill.points);
    const sign = offset >= 0 ? `+${offset}` : `${offset}`;
    return `${skill.attr}${sign}`;
}

/** Computes GURPS 4e Point Breakdown for the Character Sheet header */
export function computeCharacterPointBreakdown(player) {
    const attrPts =
        (player.st - 10) * 10 +
        (player.dx - 10) * 20 +
        (player.iq - 10) * 20 +
        (player.ht - 10) * 10;

    const secPts =
        (player.bonusHp || 0) * 2 +
        (player.bonusFp || 0) * 3 +
        (player.bonusMove || 0) * 5 +
        (player.bonusWill || 0) * 5 +
        (player.bonusPer || 0) * 5;

    const advPts = (player.advantages || []).reduce((acc, a) => acc + a.points, 0);
    const disPts = (player.disadvantages || []).reduce((acc, d) => acc + d.points, 0);
    const skillPts = (player.skills || []).reduce((acc, s) => acc + s.points, 0);
    const unspent = player.unspentCp || 0;

    return {
        attrPts,
        secPts,
        advPts,
        disPts,
        skillPts,
        unspent,
        spentTotal: attrPts + secPts + advPts + disPts + skillPts,
        grandTotal: attrPts + secPts + advPts + disPts + skillPts + unspent
    };
}