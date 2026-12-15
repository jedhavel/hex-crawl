// dungen.js

import { TILE_TYPES } from './tiles.js';
import { HEX_DIRECTIONS } from './keymap.js';
import { INHABITANT_ARCHETYPES } from './inhabitant_archetypes.js';
import { createItemInstance } from './item_templates.js';
import { DiscoveryGenerator } from './discovery.js';

export class DungeonCell {
    constructor(col, row, type = TILE_TYPES.WALL) {
        this.col = col;
        this.row = row;
        this.type = type;
        this.zone = 'SOLID'; // 'SOLID' | 'WORKED' | 'CAVERN' | 'CORRIDOR'
        this.roomId = -1;
        this.locked = false;
        this.explored = false;
        this.visible = false;
        this.lightDist = Infinity;
        this.items = [];
        this.discovery = null; // Optional DiscoveryFeature hidden on this floor or wall hex
    }
}

export class WorkedRoom {
    constructor({ id, shape, c0, r0, rw, rh, center, tiles }) {
        this.id = id;
        this.shape = shape;
        this.c0 = c0;
        this.r0 = r0;
        this.rw = rw;
        this.rh = rh;
        this.center = center;
        this.tiles = tiles;
    }
}

export class NaturalCavern {
    constructor({ id, anchor, tiles }) {
        this.id = id;
        this.anchor = anchor;
        this.tiles = tiles;
    }
}

export class DungeonLevel {
    constructor(cols = 80, rows = 80, depth = 1) {
        this.cols = cols;
        this.rows = rows;
        this.depth = depth;
        this.grid = [];
        this.rooms = [];
        this.caverns = [];
        this.inhabitants = [];
        this.discoveries = []; // 0, 1, or 2 special DiscoveryFeature objects awarding CP when revealed
        this.stairsUp = { col: 10, row: 10 };
        this.stairsDown = { col: 60, row: 60 };

        this.initEmptyGrid();
    }

    initEmptyGrid() {
        this.grid = new Array(this.rows);
        for (let r = 0; r < this.rows; r++) {
            this.grid[r] = new Array(this.cols);
            for (let c = 0; c < this.cols; c++) {
                this.grid[r][c] = new DungeonCell(c, r, TILE_TYPES.WALL);
            }
        }
    }

    inBounds(col, row) {
        return col >= 0 && col < this.cols && row >= 0 && row < this.rows;
    }

    getCell(col, row) {
        if (!this.inBounds(col, row) || !this.grid[row]) return null;
        return this.grid[row][col] || null;
    }

    setCell(col, row, type, zone = null, roomId = null) {
        const cell = this.getCell(col, row);
        if (!cell) return;
        cell.type = type;
        if (zone !== null) cell.zone = zone;
        if (roomId !== null) cell.roomId = roomId;
    }

    getInhabitantAt(col, row) {
        return this.inhabitants.find(ent => ent.col === col && ent.row === row && ent.hp > 0) || null;
    }

    getDiscoveryAt(col, row) {
        const cell = this.getCell(col, row);
        return cell ? cell.discovery : null;
    }
}

export class DungeonGenerator {
    constructor({ cols = 80, rows = 80, hexMath, discoveryOptions = {} }) {
        this.cols = cols;
        this.rows = rows;
        this.hexMath = hexMath;
        this.discoveryGenerator = new DiscoveryGenerator(discoveryOptions);
    }

    generate(depth = 1) {
        const level = new DungeonLevel(this.cols, this.rows, depth);

        this._generateCavernRegions(level);
        this._carveWorkedRooms(level);
        const nodes = this._connectRegions(level);
        this._ensureFullConnectivity(level, nodes);
        this._stylizeCavernWalls(level);
        this._placeDungeonDoors(level);
        this._placeStairs(level);
        this._spawnInhabitants(level);
        this._placeDiscoveries(level);

        return level;
    }

    _placeDiscoveries(level) {
        this.discoveryGenerator.populateLevel(level, this.hexMath);
    }

    _generateCavernRegions(level) {
        const numCavernZones = 3;

        for (let z = 0; z < numCavernZones; z++) {
            const cx = Math.floor(14 + Math.random() * (this.cols - 28));
            const cy = Math.floor(14 + Math.random() * (this.rows - 28));
            const halfW = Math.floor(9 + Math.random() * 6);
            const halfH = Math.floor(8 + Math.random() * 5);

            const minC = Math.max(3, cx - halfW);
            const maxC = Math.min(this.cols - 4, cx + halfW);
            const minR = Math.max(3, cy - halfH);
            const maxR = Math.min(this.rows - 4, cy + halfH);

            const w = maxC - minC + 1;
            const h = maxR - minR + 1;

            let ca = Array.from({ length: h }, (_, r) =>
                Array.from({ length: w }, (_, c) => {
                    const nx = (c - w / 2) / (w / 2);
                    const ny = (r - h / 2) / (h / 2);
                    const distSq = nx * nx + ny * ny;
                    if (distSq > 0.92) return 1;
                    return Math.random() < 0.44 ? 1 : 0;
                })
            );

            for (let iter = 0; iter < 4; iter++) {
                const next = Array.from({ length: h }, () => Array(w).fill(1));
                for (let r = 1; r < h - 1; r++) {
                    for (let c = 1; c < w - 1; c++) {
                        let walls = 0;
                        for (let dr = -1; dr <= 1; dr++) {
                            for (let dc = -1; dc <= 1; dc++) {
                                walls += ca[r + dr][c + dc];
                            }
                        }
                        next[r][c] = walls >= 5 ? 1 : 0;
                    }
                }
                ca = next;
            }

            const cavernTiles = [];
            for (let r = 1; r < h - 1; r++) {
                for (let c = 1; c < w - 1; c++) {
                    if (ca[r][c] === 0) {
                        const gc = minC + c;
                        const gr = minR + r;
                        const isRubble = Math.random() < 0.11;
                        level.setCell(
                            gc,
                            gr,
                            isRubble ? TILE_TYPES.RUBBLE : TILE_TYPES.CAVERN_FLOOR,
                            'CAVERN',
                            -1
                        );
                        cavernTiles.push({ col: gc, row: gr });
                    }
                }
            }

            if (cavernTiles.length > 18) {
                cavernTiles.sort(
                    (a, b) =>
                        this.hexMath.offsetDistance(a.col, a.row, cx, cy) -
                        this.hexMath.offsetDistance(b.col, b.row, cx, cy)
                );
                level.caverns.push(
                    new NaturalCavern({
                        id: z,
                        anchor: cavernTiles[0],
                        tiles: cavernTiles
                    })
                );
            }
        }
    }

    _carveWorkedRooms(level) {
        const targetRooms = 15;
        const maxRoomAttempts = 180;

        for (let attempt = 0; attempt < maxRoomAttempts && level.rooms.length < targetRooms; attempt++) {
            const shapeRoll = Math.random();
            const rw = Math.floor(5 + Math.random() * 7);
            const rh = Math.floor(5 + Math.random() * 6);
            const c0 = Math.floor(3 + Math.random() * (this.cols - rw - 6));
            const r0 = Math.floor(3 + Math.random() * (this.rows - rh - 6));

            let blocked = false;
            for (let r = r0 - 2; r <= r0 + rh + 1 && !blocked; r++) {
                for (let c = c0 - 2; c <= c0 + rw + 1; c++) {
                    const cell = level.getCell(c, r);
                    if (!cell || cell.zone !== 'SOLID') {
                        blocked = true;
                        break;
                    }
                }
            }
            if (blocked) continue;

            const roomId = level.rooms.length;
            const centerCol = Math.floor(c0 + rw / 2);
            const centerRow = Math.floor(r0 + rh / 2);
            const roomTiles = [];

            const shapeType = shapeRoll < 0.25 ? 'OCTAGON' : (shapeRoll < 0.45 ? 'CROSS' : 'RECT');

            for (let r = r0; r < r0 + rh; r++) {
                for (let c = c0; c < c0 + rw; c++) {
                    let carve = true;
                    if (shapeType === 'OCTAGON') {
                        const cornerDist =
                            Math.min(c - c0, c0 + rw - 1 - c) +
                            Math.min(r - r0, r0 + rh - 1 - r);
                        if (cornerDist < 2) carve = false;
                    } else if (shapeType === 'CROSS') {
                        const inVertBar = Math.abs(c - centerCol) <= Math.floor(rw / 4);
                        const inHorizBar = Math.abs(r - centerRow) <= Math.floor(rh / 4);
                        if (!inVertBar && !inHorizBar) carve = false;
                    }

                    if (carve) {
                        level.setCell(c, r, TILE_TYPES.FLOOR, 'WORKED', roomId);
                        roomTiles.push({ col: c, row: r });
                    }
                }
            }

            if (shapeType !== 'CROSS' && rw >= 8 && rh >= 7) {
                const pillars = [
                    { col: c0 + 2, row: r0 + 2 },
                    { col: c0 + rw - 3, row: r0 + 2 },
                    { col: c0 + 2, row: r0 + rh - 3 },
                    { col: c0 + rw - 3, row: r0 + rh - 3 }
                ];
                for (const p of pillars) {
                    const cell = level.getCell(p.col, p.row);
                    if (cell && cell.type.id === 'FLOOR') {
                        level.setCell(p.col, p.row, TILE_TYPES.PILLAR, 'WORKED', roomId);
                    }
                }
            }

            level.rooms.push(
                new WorkedRoom({
                    id: roomId,
                    shape: shapeType,
                    c0,
                    r0,
                    rw,
                    rh,
                    center: { col: centerCol, row: centerRow },
                    tiles: roomTiles
                })
            );
        }
    }

    _connectRegions(level) {
        const nodes = [];
        level.rooms.forEach((rm, idx) => {
            nodes.push({ kind: 'ROOM', idx, col: rm.center.col, row: rm.center.row });
        });
        level.caverns.forEach((cv, idx) => {
            nodes.push({ kind: 'CAVERN', idx, col: cv.anchor.col, row: cv.anchor.row });
        });

        if (nodes.length >= 2) {
            const connected = new Set([0]);
            const edges = [];

            while (connected.size < nodes.length) {
                let bestDist = Infinity;
                let bestFrom = -1;
                let bestTo = -1;

                for (const fromIdx of connected) {
                    for (let toIdx = 0; toIdx < nodes.length; toIdx++) {
                        if (connected.has(toIdx)) continue;
                        const d = this.hexMath.offsetDistance(
                            nodes[fromIdx].col, nodes[fromIdx].row,
                            nodes[toIdx].col, nodes[toIdx].row
                        );
                        if (d < bestDist) {
                            bestDist = d;
                            bestFrom = fromIdx;
                            bestTo = toIdx;
                        }
                    }
                }

                if (bestTo !== -1) {
                    connected.add(bestTo);
                    edges.push([nodes[bestFrom], nodes[bestTo]]);
                } else {
                    break;
                }
            }

            for (let extra = 0; extra < 3; extra++) {
                const a = nodes[Math.floor(Math.random() * nodes.length)];
                const b = nodes[Math.floor(Math.random() * nodes.length)];
                if (a !== b && this.hexMath.offsetDistance(a.col, a.row, b.col, b.row) < 32) {
                    edges.push([a, b]);
                }
            }

            for (const [nodeA, nodeB] of edges) {
                this._carveCorridorBetween(level, nodeA, nodeB);
            }
        }

        return nodes;
    }

    _ensureFullConnectivity(level, nodes) {
        if (nodes.length === 0) return;

        const start = nodes[0];
        let reachable = this._floodFillWalkable(level, start.col, start.row);

        for (let r = 2; r < this.rows - 2; r++) {
            for (let c = 2; c < this.cols - 2; c++) {
                const cell = level.getCell(c, r);
                if (cell && (cell.type.walkable || cell.type.id === 'DOOR_CLOSED')) {
                    const key = `${c},${r}`;
                    if (!reachable.has(key)) {
                        let nearest = null;
                        let minD = Infinity;
                        for (const rk of reachable) {
                            const [rc, rr] = rk.split(',').map(Number);
                            const d = this.hexMath.offsetDistance(c, r, rc, rr);
                            if (d < minD) {
                                minD = d;
                                nearest = { col: rc, row: rr };
                            }
                        }
                        if (nearest) {
                            this._carveCorridorBetween(level, { col: c, row: r }, nearest);
                            reachable = this._floodFillWalkable(level, start.col, start.row);
                        }
                    }
                }
            }
        }
    }

    _carveCorridorBetween(level, ptA, ptB) {
        const horizontalFirst = Math.random() < 0.5;
        const elbow = horizontalFirst
            ? { col: ptB.col, row: ptA.row }
            : { col: ptA.col, row: ptB.row };

        const leg1 = this.hexMath.offsetLineDraw(ptA.col, ptA.row, elbow.col, elbow.row);
        const leg2 = this.hexMath.offsetLineDraw(elbow.col, elbow.row, ptB.col, ptB.row);
        const fullPath = [...leg1, ...leg2];

        for (const step of fullPath) {
            const cell = level.getCell(step.col, step.row);
            if (!cell) continue;
            if (cell.zone === 'SOLID') {
                level.setCell(step.col, step.row, TILE_TYPES.FLOOR, 'CORRIDOR', -1);
            }
        }
    }

    _floodFillWalkable(level, startCol, startRow) {
        const visited = new Set();
        const queue = [{ col: startCol, row: startRow }];
        visited.add(`${startCol},${startRow}`);

        while (queue.length > 0) {
            const curr = queue.shift();
            for (const dirKey of Object.keys(HEX_DIRECTIONS)) {
                const nb = this.hexMath.getNeighborOffset(curr.col, curr.row, dirKey);
                const key = `${nb.col},${nb.row}`;
                if (visited.has(key)) continue;
                const cell = level.getCell(nb.col, nb.row);
                if (cell && (cell.type.walkable || cell.type.id === 'DOOR_CLOSED')) {
                    visited.add(key);
                    queue.push(nb);
                }
            }
        }
        return visited;
    }

    _stylizeCavernWalls(level) {
        for (let r = 1; r < this.rows - 1; r++) {
            for (let c = 1; c < this.cols - 1; c++) {
                const cell = level.getCell(c, r);
                if (cell.type.id !== 'WALL') continue;

                let touchesCavern = false;
                let touchesWorked = false;
                for (const dirKey of Object.keys(HEX_DIRECTIONS)) {
                    const nb = this.hexMath.getNeighborOffset(c, r, dirKey);
                    const nCell = level.getCell(nb.col, nb.row);
                    if (!nCell) continue;
                    if (nCell.zone === 'CAVERN') touchesCavern = true;
                    if (nCell.zone === 'WORKED') touchesWorked = true;
                }
                if (touchesCavern && !touchesWorked) {
                    cell.type = TILE_TYPES.CAVERN_WALL;
                }
            }
        }
    }

    _placeDungeonDoors(level) {
        for (let r = 2; r < this.rows - 2; r++) {
            for (let c = 2; c < this.cols - 2; c++) {
                const cell = level.getCell(c, r);
                if (!cell || cell.zone !== 'CORRIDOR' || cell.type.id !== 'FLOOR') continue;

                let adjacentWorked = false;
                let adjacentDoor = false;
                let wallCount = 0;

                for (const dirKey of Object.keys(HEX_DIRECTIONS)) {
                    const nb = this.hexMath.getNeighborOffset(c, r, dirKey);
                    const nCell = level.getCell(nb.col, nb.row);
                    if (!nCell) continue;
                    if (nCell.zone === 'WORKED' && nCell.type.walkable) adjacentWorked = true;
                    if (nCell.type.id === 'DOOR_CLOSED') adjacentDoor = true;
                    if (!nCell.type.walkable && nCell.type.id !== 'DOOR_CLOSED') wallCount++;
                }

                if (adjacentWorked && !adjacentDoor && wallCount >= 3) {
                    if (Math.random() < 0.78) {
                        cell.type = TILE_TYPES.DOOR_CLOSED;
                        cell.locked = Math.random() < 0.15;
                    }
                }
            }
        }
    }

    _placeStairs(level) {
        const candidates = [];

        level.rooms.forEach(rm => {
            const c = level.getCell(rm.center.col, rm.center.row);
            if (c && c.type.walkable) candidates.push({ col: rm.center.col, row: rm.center.row });
        });
        level.caverns.forEach(cv => {
            const c = level.getCell(cv.anchor.col, cv.anchor.row);
            if (c && c.type.walkable) candidates.push({ col: cv.anchor.col, row: cv.anchor.row });
        });

        if (candidates.length >= 2) {
            const upSpot = candidates[0];
            let downSpot = candidates[candidates.length - 1];
            let maxDist = -1;

            for (const cand of candidates) {
                const d = this.hexMath.offsetDistance(upSpot.col, upSpot.row, cand.col, cand.row);
                if (d > maxDist) {
                    maxDist = d;
                    downSpot = cand;
                }
            }

            level.stairsUp = upSpot;
            level.stairsDown = downSpot;
        } else {
            level.stairsUp = { col: 10, row: 10 };
            level.stairsDown = { col: 65, row: 65 };
        }

        level.setCell(level.stairsUp.col, level.stairsUp.row, TILE_TYPES.STAIRS_UP);
        level.setCell(level.stairsDown.col, level.stairsDown.row, TILE_TYPES.STAIRS_DOWN);
    }

    _spawnInhabitants(level) {
        level.inhabitants = [];
        const availablePool = INHABITANT_ARCHETYPES.filter(
            arch => arch.minDepth <= level.depth
        );

        const targetCount = 16 + Math.min(12, level.depth * 3);
        let nextEntityId = 1;
        let attempts = 0;

        while (level.inhabitants.length < targetCount && attempts < 600) {
            attempts++;
            const col = Math.floor(2 + Math.random() * (this.cols - 4));
            const row = Math.floor(2 + Math.random() * (this.rows - 4));
            const cell = level.getCell(col, row);

            if (!cell || !cell.type.walkable) continue;
            if (cell.type.id === 'STAIRS_UP' || cell.type.id === 'STAIRS_DOWN') continue;

            if (this.hexMath.offsetDistance(col, row, level.stairsUp.col, level.stairsUp.row) < 6) continue;
            if (level.getInhabitantAt(col, row)) continue;

            const template = availablePool[Math.floor(Math.random() * availablePool.length)];
            const depthBonusHp = Math.floor((level.depth - 1) * 1.5);

            const carriedItems = [];
            if (template.equippedWeaponId) {
                const w = createItemInstance(template.equippedWeaponId);
                if (w) carriedItems.push(w);
            }
            if (template.equippedArmorId) {
                const a = createItemInstance(template.equippedArmorId);
                if (a) carriedItems.push(a);
            }
            if (template.lootIds) {
                for (const lid of template.lootIds) {
                    if (Math.random() < 0.65) {
                        const extra = createItemInstance(lid);
                        if (extra) carriedItems.push(extra);
                    }
                }
            }

            level.inhabitants.push({
                uid: nextEntityId++,
                typeId: template.id,
                name: template.name,
                glyph: template.glyph,
                color: template.color,
                col,
                row,
                facing: Object.keys(HEX_DIRECTIONS)[Math.floor(Math.random() * 6)],
                st: template.st,
                dx: template.dx,
                iq: template.iq,
                ht: template.ht,
                hp: template.hp + depthBonusHp,
                maxHp: template.hp + depthBonusHp,
                move: template.move,
                dodge: template.dodge,
                dr: template.dr,
                skill: template.skill,
                dmgDie: template.dmgDie,
                dmgMod: template.dmgMod,
                dmgType: template.dmgType,
                weapon: template.weapon,
                behavior: template.behavior,
                inventory: carriedItems,
                alerted: false
            });
        }
    }
}
