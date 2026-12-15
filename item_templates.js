// item_templates.js

export const ITEM_TEMPLATES = {
    // Off-Hand Light Sources
    torch: {
        templateId: 'torch',
        name: 'Wooden Torch',
        category: 'LIGHT',
        glyph: '~',
        color: '#f59e0b',
        lightRadius: 2,
        weight: 1.0,
        desc: 'Pitch-soaked pine torch illuminating a 3-yard radius when held in the off-hand.'
    },
    hooded_lantern: {
        templateId: 'hooded_lantern',
        name: 'Hooded Brass Lantern',
        category: 'LIGHT',
        glyph: '~',
        color: '#fbbf24',
        lightRadius: 3,
        weight: 2.0,
        desc: 'Oil-burning shuttered lantern illuminating a 6-yard radius.'
    },

    // Shields (Off-Hand Active Block & Defense Bonus)
    buckler: {
        templateId: 'buckler',
        name: 'Iron Buckler',
        category: 'SHIELD',
        skillId: 'shield',
        glyph: ')',
        color: '#94a3b8',
        db: 1,
        blockMod: 0,
        weight: 8.0,
        desc: 'Compact bossed iron buckler (DB +1). Allows 1 Shield Block per second and +1 to all Active Defenses.'
    },
    medium_shield: {
        templateId: 'medium_shield',
        name: 'Oak Round Shield',
        category: 'SHIELD',
        skillId: 'shield',
        glyph: ')',
        color: '#d97706',
        db: 2,
        blockMod: 0,
        weight: 15.0,
        desc: 'Iron-rimmed oak target shield (DB +2). Grants +2 DB to Dodge, Parry, and Block.'
    },
    large_shield: {
        templateId: 'large_shield',
        name: 'Steel Heater Shield',
        category: 'SHIELD',
        skillId: 'shield',
        glyph: ')',
        color: '#38bdf8',
        db: 3,
        blockMod: 0,
        weight: 25.0,
        desc: 'Heavy knightly kite shield (DB +3). Superior +3 Defense Bonus, though heavy to carry.'
    },

    // Weapons (each lists its governing skillId & GURPS 4e parry properties directly)
    broadsword: {
        templateId: 'broadsword',
        name: 'Broadsword',
        category: 'WEAPON',
        skillId: 'broadsword',
        glyph: '|',
        color: '#38bdf8',
        dmgDie: 1,
        dmgMod: 1,
        dmgType: 'cut',
        skillBonus: 0,
        parryMod: 0,
        unbalanced: false,
        canParry: true,
        reach: '1',
        weight: 3.0,
        desc: 'Balanced TL3 steel cutting blade (sw+1 cut, Parry 0).'
    },
    rusty_shortsword: {
        templateId: 'rusty_shortsword',
        name: 'Rusty Shortsword',
        category: 'WEAPON',
        skillId: 'shortsword',
        glyph: '|',
        color: '#94a3b8',
        dmgDie: 1,
        dmgMod: -1,
        dmgType: 'cut',
        skillBonus: 0,
        parryMod: 0,
        unbalanced: false,
        canParry: true,
        reach: '1',
        weight: 2.0,
        desc: 'Notched goblin blade; light and balanced for parrying (Parry 0), though lacking edge.'
    },
    short_spear: {
        templateId: 'short_spear',
        name: 'Short Spear',
        category: 'WEAPON',
        skillId: 'spear',
        glyph: '|',
        color: '#fb923c',
        dmgDie: 1,
        dmgMod: 0,
        dmgType: 'imp',
        skillBonus: 0,
        parryMod: 0,
        unbalanced: false,
        canParry: true,
        reach: '1, 2',
        weight: 2.5,
        desc: 'Ash-hafted thrusting spear dealing impaling wounds (thr+1 imp, Parry 0).'
    },
    cleaver_axe: {
        templateId: 'cleaver_axe',
        name: 'Orcish Cleaver Axe',
        category: 'WEAPON',
        skillId: 'axe_mace',
        glyph: '|',
        color: '#f87171',
        dmgDie: 1,
        dmgMod: 2,
        dmgType: 'cut',
        skillBonus: -1,
        parryMod: 0,
        unbalanced: true,
        canParry: true,
        reach: '1',
        weight: 4.5,
        desc: 'Heavy iron war-axe (sw+2 cut, Parry 0U). Unbalanced: cannot parry on a turn you attack with it.'
    },
    fine_rapier: {
        templateId: 'fine_rapier',
        name: 'Fine Steel Saber',
        category: 'WEAPON',
        skillId: 'broadsword',
        glyph: '|',
        color: '#fbbf24',
        dmgDie: 1,
        dmgMod: 1,
        dmgType: 'cut',
        skillBonus: 2,
        parryMod: 0,
        unbalanced: false,
        canParry: true,
        reach: '1',
        weight: 2.5,
        desc: 'Master-forged cavalry blade granting +2 to effective Broadsword skill and +1 effective Parry.'
    },
    warhammer: {
        templateId: 'warhammer',
        name: 'Steel Warhammer',
        category: 'WEAPON',
        skillId: 'axe_mace',
        glyph: '|',
        color: '#e2e8f0',
        dmgDie: 1,
        dmgMod: 3,
        dmgType: 'cr',
        skillBonus: -1,
        parryMod: 0,
        unbalanced: true,
        canParry: true,
        reach: '1',
        weight: 5.0,
        desc: 'Spiked crushing head (sw+3 cr, Parry 0U). Unbalanced: cannot parry after swinging.'
    },

    // Armor
    leather_jerkin: {
        templateId: 'leather_jerkin',
        name: 'Leather Jerkin',
        category: 'ARMOR',
        glyph: '[',
        color: '#d97706',
        dr: 2,
        dodgeMod: 0,
        moveMod: 0,
        weight: 4.0,
        desc: 'Boiled torso leather offering DR 2 with zero agility penalty.'
    },
    tattered_hide: {
        templateId: 'tattered_hide',
        name: 'Tattered Hide Vest',
        category: 'ARMOR',
        glyph: '[',
        color: '#a8a29e',
        dr: 1,
        dodgeMod: 0,
        moveMod: 0,
        weight: 3.0,
        desc: 'Patched monster-hide vest providing light DR 1 protection.'
    },
    studded_leather: {
        templateId: 'studded_leather',
        name: 'Studded Leather Hauberk',
        category: 'ARMOR',
        glyph: '[',
        color: '#38bdf8',
        dr: 3,
        dodgeMod: 0,
        moveMod: 0,
        weight: 8.0,
        desc: 'Riveted leather rings providing reliable DR 3 without slowing movement.'
    },
    chainmail_shirt: {
        templateId: 'chainmail_shirt',
        name: 'Iron Chainmail Shirt',
        category: 'ARMOR',
        glyph: '[',
        color: '#cbd5e1',
        dr: 4,
        dodgeMod: -1,
        moveMod: -1,
        weight: 16.0,
        desc: 'Interlocking steel mail (DR 4). Heavy (-1 Dodge, -1 Move).'
    },
    gargoyle_plate: {
        templateId: 'gargoyle_plate',
        name: 'Carved Basalt Breastplate',
        category: 'ARMOR',
        glyph: '[',
        color: '#94a3b8',
        dr: 5,
        dodgeMod: -1,
        moveMod: -1,
        weight: 18.0,
        desc: 'Heavy stone-forged cuirass (DR 5). Bulky (-1 Dodge, -1 Move).'
    },

    // Consumables / Food / Misc
    food_ration: {
        templateId: 'food_ration',
        name: 'Travel Rations',
        category: 'FOOD',
        glyph: '%',
        color: '#d97706',
        nutrition: 450,
        healFp: 1,
        weight: 1.0,
        desc: 'Hardtack, salted jerky, and dried fruit. Restores 450 satiety and 1 FP.'
    },
    healing_draught: {
        templateId: 'healing_draught',
        name: 'Minor Healing Draught',
        category: 'CONSUMABLE',
        glyph: '!',
        color: '#34d399',
        healHp: 4,
        weight: 0.5,
        desc: 'Bitter herbal alchemical tonic that restores 4 HP when drunk.'
    },
    vigor_tonic: {
        templateId: 'vigor_tonic',
        name: 'Endurance Tonic',
        category: 'CONSUMABLE',
        glyph: '!',
        color: '#60a5fa',
        healFp: 4,
        weight: 0.5,
        desc: 'Invigorating elixir that restores 4 FP immediately.'
    },
    rat_pelt: {
        templateId: 'rat_pelt',
        name: 'Thick Dire Rat Pelt',
        category: 'TROPHY',
        glyph: ',',
        color: '#a8a29e',
        weight: 1.0,
        desc: 'Coarse fur pelt salvaged from a giant subterranean rat.'
    }
};

let nextItemUid = 1;

export function isStackableItem(item) {
    return Boolean(item && (item.category === 'CONSUMABLE' || item.category === 'FOOD'));
}

export function createItemInstance(templateId, qty = 1) {
    const tpl = ITEM_TEMPLATES[templateId];
    if (!tpl) return null;
    return {
        uid: nextItemUid++,
        qty: isStackableItem(tpl) ? qty : 1,
        ...tpl
    };
}