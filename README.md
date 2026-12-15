# GURPS Hex Crawl Roguelike

## Notes
1. Game will progress from seeming fantasy to hard scifi as the character descends into the dungeon levels.
2. Equipment tech level will increase as the player delves. For example, the early game includes potions, the mid game, injectors and auto-injectors, and the late game, installed nano-swarms.
Among other traits, as the tech progresses the consumeables act faster, and require less prep time from the player.
Example progression: potions take up to 2 turns to fetch from backpack, and 4 turns to activate once consumed (2+4)
Injectors (4+1) Have to prepare the injection. Can prepare ahead of time. Needs syringe and concentrated potion (bottle)
Auto-injectors (2+1)
Embedded hardware (0+0) Costs no time, consumeable
Nano swarm (0+0) Recharges

## Run 
1. Windows powershell: `python -c "import http.server, socketserver; h = http.server.SimpleHTTPRequestHandler; h.extensions_map.update({'.js': 'application/javascript', '.mjs': 'application/javascript'}); socketserver.TCPServer(('127.0.0.1', 8000), h).serve_forever()"`
