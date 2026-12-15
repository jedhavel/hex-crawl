// discovery.js
/**
 * Procedural Discovery & Exploration Progression Engine (GURPS 4e Character Points)
 * ---------------------------------------------------------------------------------
 * Rather than awarding Character Points (CP) for combat kills, dungeon levels have a
 * chance to generate 1 or 2 special Discovery Features hidden across rooms, caverns,
 * or dressed/rough walls. When the delver's light (FOV) reveals a discovery hex for
 * the first time, they earn +1 CP and uncover a rich procedural vignette!
 */

import { HEX_DIRECTIONS } from './keymap.js';

const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

const LORE_AUTHORS = [
    'Arch-Cartographer Vaelen of Greywatch',
    'Sister Meridia of the Sunken Reliquary',
    'Magister Orin Thorne (Disgraced)',
    'Guildmaster Harek Iron-Thumb',
    'an unnamed prisoner scratching with a bent nail',
    'Brother Caelum, Third Lantern-Bearer'
];

const ANCIENT_ERAS = [
    'the First Subterranean Schism',
    'the Siege of the Basalt Vaults',
    'the Third Delving of Oakhaven',
    'the Starving Winter of 412',
    'the Reign of the Blind Prelate'
];

const TREASURE_LANDMARKS = [
    'three paces beneath the split weeping willow east of the old gallows',
    'behind the false keystone of the dry aqueduct outside Blackford',
    'under the hearthstone of a burned coaching inn on the King’s Road',
    'sealed in pitch inside the hollow idol of a drowned river-chapel',
    'at the bottom of a collapsed salt-cistern marked with three crow skulls'
];

const GRAFFITI_SUBJECTS = [
    'a wildly graphic anatomical mural of a two-headed ogre devouring a tax collector in lurid ochre and charcoal',
    'a sprawling, unhinged charcoal fresco of horned subterranean revelers engaged in an explicit, grotesque victory feast',
    'a brutally vivid blood-and-chalk caricature of the local Baron impaled upon a tower of mismatched femurs and tankards',
    'a feverish, anatomically exaggerated relief scratched into the mortar depicting goblins mocking a scandalously undressed paladin',
    'an audacious, shockingly detailed soot-and-pigment tableau of a hydra entangled with a troupe of doomed jesters'
];

const BONE_DETAILS = [
    'clutching a snapped surveyor’s compass and an empty silver locket',
    'arranged in a neat, eerie spiral around a cold tallow candle stub',
    'wearing the rusted collar-badge of a royal sapper company lost decades ago',
    'still pinned beneath a fallen lintel stone with tally marks carved into its own shield-rim',
    'missing every left finger-bone, with a faded wax seal pressed between its jaws'
];

const RELIC_SUBJECTS = [
    'a cracked astrolabe calibrated to constellations visible only from the southern hemisphere',
    'a petrified subterranean fungal crown dusted with luminescent amber spores',
    'amason’s plumb-bob cast from meteoric iron that hums faintly near worked pillars',
    'astone libation basin etched with hydrological survey depths of the lower caverns'
];

export const DISCOVERY_ARCHETYPES = [
    {
        id: 'treasure_map',
        name: 'Weathered Treasure Map',
        glyph: '?',
        color: '#facc15',
        placement: 'FLOOR', // 'FLOOR' | 'WALL'
        cpAward: 1,
        generateDescription(depth) {
            const landmark = pick(TREASURE_LANDMARKS);
            const author = pick(LORE_AUTHORS);
            const marginNote = pick([
                'The margins warn of a poisoned brass latch on the coffer.',
                'Red ink circles a secondary shaft leading out to a dry ravine.',
                'Half the parchment smells of lamp-oil, stained with old boot-mud.',
                'Ciphered shorthand along the border lists coinage from an extinct mint.'
            ]);
            return `Tucked inside a waxed bone scroll-tube on Depth ${depth}, you uncover a hand-drawn vellum map inked by ${author}. Triangulation lines point to a buried cache hidden ${landmark}. ${marginNote}`;
        }
    },
    {
        id: 'book_of_lore',
        name: 'Moldering Book of Lore',
        glyph: '?',
        color: '#38bdf8',
        placement: 'FLOOR',
        cpAward: 1,
        generateDescription(depth) {
            const author = pick(LORE_AUTHORS);
            const era = pick(ANCIENT_ERAS);
            const topic = pick([
                'treatise on subterranean air-currents and choke-damp pockets',
                'field ledger cataloging the masonry marks of the lower vaults',
                'heretical chronicle detailing why the upper portcullis was sealed',
                'bestiary margin-journal analyzing the nocturnal habits of cavern predators'
            ]);
            return `Resting atop a flat flagstone at Depth ${depth} lies an iron-clasped codex compiled by ${author} during ${era}. Its vellum pages preserve a rare ${topic}, sharpening your understanding of this underworld.`;
        }
    },
    {
        id: 'graphic_graffiti',
        name: 'Wildly Graphic Wall Graffiti',
        glyph: '§',
        color: '#f472b6',
        placement: 'WALL',
        cpAward: 1,
        generateDescription(depth) {
            const art = pick(GRAFFITI_SUBJECTS);
            const caption = pick([
                'Beneath it, jagged tavern-cant curses every quartermaster who short-weighed rations.',
                'Hidden cleverly inside the lurid linework are directional tally-marks warning of ambush alleys.',
                'Whoever painted this in the pitch dark possessed unsettling anatomical precision and zero shame.',
                'Scratched below the spectacle is a defiant epitaph: "WE DRANK THE OIL BEFORE THEY BROKE THE DOOR."'
            ]);
            return `Torchlight catches ${art} splashed across the stone wall of Depth ${depth}. ${caption}`;
        }
    },
    {
        id: 'pile_of_bones',
        name: 'Ancient Pile of Bones',
        glyph: '&',
        color: '#e2e8f0',
        placement: 'FLOOR',
        cpAward: 1,
        generateDescription(depth) {
            const detail = pick(BONE_DETAILS);
            const lesson = pick([
                'Studying the fractures and gear placement teaches you a grim lesson about survival down here.',
                'A chalk arrow beside the ribs points away from a dead-end choke point.',
                'The calcified remains date back to an expedition that underestimated how fast torches burn.'
            ]);
            return `Half-buried in dust on Depth ${depth} lies a bleached pile of delver bones, ${detail}. ${lesson}`;
        }
    },
    {
        id: 'surveyor_shrine',
        name: 'Forgotten Delver’s Cairn',
        glyph: '*',
        color: '#c084fc',
        placement: 'FLOOR',
        cpAward: 1,
        generateDescription(depth) {
            const relic = pick(RELIC_SUBJECTS).replace('amason', 'a mason').replace('astone', 'a stone');
            const era = pick(ANCIENT_ERAS);
            return `Stacked stones in a quiet recess of Depth ${depth} shelter ${relic}, left behind as a waypoint marker during ${era}. Deciphering its survey notches broadens your dungeoneering insight.`;
        }
    }
];

let nextDiscoveryUid = 1;

export class DiscoveryFeature {
    constructor({
        uid,
        archetypeId,
        name,
        glyph,
        color,
        placement,
        col,
        row,
        depth,
        cpAward = 1,
        description
    }) {
        this.uid = uid;
        this.archetypeId = archetypeId;
        this.name = name;
        this.glyph = glyph;
        this.color = color;
        this.placement = placement; // 'FLOOR' | 'WALL'
        this.col = col;
        this.row = row;
        this.depth = depth;
        this.cpAward = cpAward;
        this.description = description;
        this.discovered = false;
    }
}

export class DiscoveryGenerator {
    /**
     * @param {Object} options
     * @param {number} [options.spawnChance=0.75] - Chance a level contains 1-2 discoveries
     * @param {number} [options.secondDiscoveryChance=0.45] - If spawning, chance of 2 instead of 1
     */
    constructor({ spawnChance = 0.75, secondDiscoveryChance = 0.45 } = {}) {
        this.spawnChance = spawnChance;
        this.secondDiscoveryChance = secondDiscoveryChance;
    }

    /**
     * Roll how many discoveries appear on this level (0, 1, or 2).
     */
    rollDiscoveryCount() {
        if (Math.random() > this.spawnChance) return 0;
        return Math.random() < this.secondDiscoveryChance ? 2 : 1;
    }

    /**
     * Populates 0, 1, or 2 procedural DiscoveryFeature instances into a DungeonLevel.
     * Ensures discoveries aren't placed right on top of Stairs Up so the player
     * actually explores to reveal them.
     */
    populateLevel(level, hexMath) {
        level.discoveries = [];
        const count = this.rollDiscoveryCount();
        if (count === 0) return level.discoveries;

        const floorCandidates = [];
        const wallCandidates = [];

        for (let r = 2; r < level.rows - 2; r++) {
            for (let c = 2; c < level.cols - 2; c++) {
                const cell = level.getCell(c, r);
                if (!cell) continue;

                // Keep discoveries at least 8 hexes away from starting Stairs Up so FOV doesn't pop them on frame 0
                const distFromSpawn = hexMath.offsetDistance(c, r, level.stairsUp.col, level.stairsUp.row);
                if (distFromSpawn < 8) continue;

                if (
                    cell.type.walkable &&
                    cell.type.id !== 'STAIRS_UP' &&
                    cell.type.id !== 'STAIRS_DOWN' &&
                    cell.type.id !== 'DOOR_OPEN' &&
                    (cell.zone === 'WORKED' || cell.zone === 'CAVERN')
                ) {
                    floorCandidates.push({ col: c, row: r });
                } else if (cell.type.id === 'WALL' || cell.type.id === 'CAVERN_WALL') {
                    // Wall graffiti must border at least one walkable room/cavern/corridor hex so FOV can illuminate it!
                    let bordersWalkable = false;
                    for (const dirKey of Object.keys(HEX_DIRECTIONS)) {
                        const nb = hexMath.getNeighborOffset(c, r, dirKey);
                        const nCell = level.getCell(nb.col, nb.row);
                        if (nCell && nCell.type.walkable) {
                            bordersWalkable = true;
                            break;
                        }
                    }
                    if (bordersWalkable) {
                        wallCandidates.push({ col: c, row: r });
                    }
                }
            }
        }

        const usedArchetypes = new Set();

        for (let i = 0; i < count; i++) {
            const availablePool = DISCOVERY_ARCHETYPES.filter(a => !usedArchetypes.has(a.id));
            if (availablePool.length === 0) break;

            const archetype = pick(availablePool);
            const candidates = archetype.placement === 'WALL' ? wallCandidates : floorCandidates;
            if (candidates.length === 0) continue;

            // Pick a spot not too close to an already-placed discovery
            let chosenSpot = null;
            for (let attempt = 0; attempt < 40; attempt++) {
                const cand = pick(candidates);
                const cell = level.getCell(cand.col, cand.row);
                if (!cell || cell.discovery) continue;

                const tooClose = level.discoveries.some(
                    d => hexMath.offsetDistance(cand.col, cand.row, d.col, d.row) < 12
                );
                if (!tooClose) {
                    chosenSpot = cand;
                    break;
                }
            }

            if (!chosenSpot) continue;

            const feature = new DiscoveryFeature({
                uid: nextDiscoveryUid++,
                archetypeId: archetype.id,
                name: archetype.name,
                glyph: archetype.glyph,
                color: archetype.color,
                placement: archetype.placement,
                col: chosenSpot.col,
                row: chosenSpot.row,
                depth: level.depth,
                cpAward: archetype.cpAward,
                description: archetype.generateDescription(level.depth)
            });

            const targetCell = level.getCell(chosenSpot.col, chosenSpot.row);
            targetCell.discovery = feature;
            level.discoveries.push(feature);
            usedArchetypes.add(archetype.id);
        }

        return level.discoveries;
    }
}
