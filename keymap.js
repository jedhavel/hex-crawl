// keymap.js

export const HEX_DIRECTIONS = {
    NW: { key: 'W', label: 'North-West', arrow: '↖', angle: (-120 * Math.PI) / 180, dq: 0, dr: -1 },
    NE: { key: 'E', label: 'North-East', arrow: '↗', angle: (-60 * Math.PI) / 180, dq: 1, dr: -1 },
    W:  { key: 'A', label: 'West',       arrow: '←', angle: (180 * Math.PI) / 180,  dq: -1, dr: 0 },
    E:  { key: 'D', label: 'East',       arrow: '→', angle: 0,                      dq: 1, dr: 0 },
    SW: { key: 'Z', label: 'South-West', arrow: '↙', angle: (120 * Math.PI) / 180,  dq: -1, dr: 1 },
    SE: { key: 'X', label: 'South-East', arrow: '↘', angle: (60 * Math.PI) / 180,   dq: 0, dr: 1 }
};

export const KEY_TO_DIR = {
    w: 'NW',
    e: 'NE',
    a: 'W',
    d: 'E',
    z: 'SW',
    x: 'SE'
};

export const KEYMAP = {
    PICKUP: ['g', ','],
    PICKUP_ALL_MODAL: 'Tab',
    CANCEL: 'Escape',
    INVENTORY: 'i',
    CHARACTER_SHEET: 'c',
    QUAFF: 'q',
    EAT_SHIFT_KEY: 'E',
    REST: 'r',
    LOOK: 'l',
    MINIMAP: 'm',
    REVEAL_DEBUG: 'v',
    DOOR: 'o',
    STAIRS_UP: '<',
    STAIRS_DOWN: '>',
    STAIRS_USE: 'Enter',
    WAIT_KEY: 's',
    WAIT_CODE: 'Space',
    ZOOM_IN: ['=', '+'],
    ZOOM_OUT: ['-', '_']
};
