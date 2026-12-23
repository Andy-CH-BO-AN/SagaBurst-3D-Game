# SagaBurst 3D Game

**English** | [繁體中文](./README.zh-TW.md)

Fight alongside Viking and Roman armies, command troops, build a persistent military career, and take to the skies on a giant eagle. **SagaBurst** is a 3D action game for desktop computers with a keyboard and mouse.

## Play

[**Play in your browser**](https://andy-ch-bo-an.github.io/SagaBurst-3D-Game/) · [**Download the desktop game**](https://github.com/Andy-CH-BO-AN/SagaBurst-3D-Game/releases/latest)

This guide describes [**SagaBurst v3.0.1**](./docs/releases/v3.0.1.md) (see the [v2.0.0 release notes](./docs/releases/v2.0.0.md) for the v1.x upgrade).

> **Upgrading from v1.x:** v2.0.0 uses a new Career save format. Career characters from v1.x are not loaded; start a new Career. Old data is left untouched on the device. Defense Campaign progress carries over.

- **Windows x64:** extract the whole ZIP and open `SagaBurst.exe`. Keep the extracted files together.
- **macOS Apple Silicon:** extract the ZIP, move `SagaBurst.app` to Applications, and follow the included [first-launch instructions](./MACOS-FIRST-LAUNCH.txt). The app is not Apple-notarized; you may need **System Settings → Privacy & Security → Open Anyway**.
- Windows builds are unsigned and may show SmartScreen. For the official download, choose **More info → Run anyway** if you trust it.

Desktop downloads include the game assets and work offline. No development tools are needed.

Click the game view to capture the mouse and control the camera. `Esc` releases the cursor; Career and Training Ground also offer a pause menu.

## Quick start

We recommend starting with **Career** from the main menu:

1. **Pick a Roman or Viking faction card and create a character.** You begin in the recruit training ground; follow the on-screen hints to practice movement, `Tab` equipment, melee, shields, archery, and riding. Finishing awards 100 merit and returns you to town.
2. **Buy your first weapon.** Visit the weapon shop in town, then press `Tab` to open your inventory and equip it. Press `E` near an NPC to talk.
3. **Take a mission from the Sergeant.** Start with a Recruit mission such as a bandit hunt, follow the arrow near the bottom of the screen, and stay with your squad leader.
4. **Earn merit and get promoted.** Battles, duels, arena trials and races award merit; once you reach a rank's threshold, speak to the matching NPC to accept the promotion.
5. **Grow stronger.** Buy a mount, choose a T4 / T5 class, recruit a personal squad, and try higher-rank missions. Townspeople react to your milestones and point you to the next step.

To learn the controls first, try **Training Ground**. To set up your own armies, use **Custom Battle**.

## Basic controls

| Control | Action |
| --- | --- |
| `W` `A` `S` `D` | Move; mounted steering depends on the mount |
| Mouse | Look / steer the eagle |
| `Shift` | Sprint / fly faster |
| `Space` | Jump on foot or on ground mounts |
| Left Mouse | Melee attack; eagle strike while riding xongkoro and not aiming |
| Hold Right Mouse or `F` | Raise an equipped shield, or aim a ranged weapon |
| Right Mouse / `F` + hold/release Left Mouse | Draw / fire a bow |
| Right Mouse / `F` + click Left Mouse | Throw a Pilum |
| `E` | Talk / interact / pick up equipment / mount / dismount |
| `Tab` | Character and inventory; equipment in Training Ground |
| `I` | Alternative inventory key in battles and Training Ground |
| Mouse wheel | Switch weapons / shields; select targets or orders in command mode |
| `Q` | Toggle the wheel between weapons and commands; close an order submenu / cancel formation placement; close Career panels |
| Middle Mouse | Confirm the highlighted command target or order |
| `V` | On-foot shield bash with an equipped shield (shoves enemies and breaks a raised guard) |
| `G` | Open / close an outpost gate when gate control is available |
| `H` | Skip the deployment countdown in Bridgehead Battle and the Town Siege missions (solo / co-op host) |
| `P` | Toggle Photo Mode in battle (freezes combat, hides HUD, free camera; `P` or `Esc` to exit) |
| `Esc` | Close UI / release the cursor; pause in Career and Training Ground (also offers manual mission save `S` and presentation toggles) |

**Spectator:** use movement keys and the mouse, `Space` / `Ctrl` to rise / descend, and `Shift` to move faster.

### Combat tips

- **Bows:** hold Right Mouse to aim, hold Left Mouse to draw, then release Left Mouse to fire. Pilum uses a click while aiming. On a trackpad, hold `F` instead of Right Mouse and click to draw and release.
- **Shields:** only attacks that physically hit the shield are blocked. Side and rear attacks can still hit your body, and shields have limited battle durability. Press **`V`** on foot to **shield bash** and break an enemy's raised guard. Raising your shield just before a melee strike lands triggers a **perfect parry**, staggering on-foot attackers (mounted and eagle attacks cannot be parried).
- Ranged weapons and shields cannot be equipped together; switching with the wheel stows the conflicting item. **Headshots** deal bonus damage, and firing from elevated ground extends bow reach.
- **Cavalry charges:** mounted melee keeps moving through the enemy line, striking with the weapon and the mount's impact. Armored Horses and Armored Snow Leopards carry their own armor that absorbs hits until it wears down.
- **Weather and terrain:** steep slopes affect ground movement speed. In field battles and town missions, mist reduces ranged reach and rain reduces both ranged reach and ground movement speed. The Town and the town maps also show sunny, dusk, overcast, foggy, or rainy skies. Weather does not affect play in the peacetime Town, arenas, or LAN co-op.
- **Presentation toggles:** the main menu and pause menus let you toggle **Hit Feel**, **Blood Mist**, **Dynamic Music**, and **Friend-or-Foe Rim Light** (blue for allies, orange for enemies; disable for hardcore play).
- Battlefield camps provide equipment, ammunition, and spare horses.
- **Large battles:** in solo play, battles with 300 or more fighters (Custom Battle, Defense Campaign, and Career field battles), Outpost Last Stand, both Commander V sieges, Sky Raid, Operation Decapitation, and the retirement final stand simulate the armies in a background Web Worker so the game stays smooth. These battlefields wait for you: click the game view to start the fight, and any deployment countdown starts with that click.

### Flying xongkoro

Press **`W` to take off**, steer with the **mouse**, use **`A` / `D` to turn**, and hold **`Shift` to accelerate**. The eagle keeps moving forward in flight. Hold **`S` to slow down**, approach open ground at low altitude, and land before dismounting safely. You can dismount in the air, but you will fall.

Left Mouse triggers an eagle strike when you are not aiming. Hold Right Mouse with a ranged weapon to aim from the rider's view, then fire normally. While aiming, you can look around within a limited arc; aiming toward its edge also turns the eagle.

## Game modes

### Career

Create a Roman or Viking character and rise through **Recruit → Soldier → Veteran → Captain → Commander**.

Press `E` near service NPCs to talk, including while mounted. Shops buy and sell weapons, shields, and mounts; `Tab` opens your character, inventory, and available squad equipment pages.

#### Tutorials

New characters begin with movement, equipment, melee, shields, archery, and horse practice. Instructions appear below the compass. Press `Esc` to use the tutorial's reset, retry, and defer buttons while paused. Completing the practice saves **100 merit once** and returns you to town; borrowed gear stays in the training scene. You can defer the tutorial and resume through the **Sergeant**, or skip it for good: the tutorial card, the town NPCs' tutorial dialogue, and the Sergeant's panel offer a skip button that pays out any one-time tutorial merit you have not yet earned.

Back in town, follow the marker to the Sergeant. Buying your first weapon awards **20 merit once**, and you can spar with the Cavalry Captain (**500 merit for a win, 20 for a normal defeat**, without affecting formal duel unlocks). After two normally settled battle missions and enough merit for a horse, the Sergeant introduces the horse shop; your first horse purchase awards **50 merit once**.

Your first formal **Captain** appointment unlocks a 30-soldier command drill (including **Testudo** and **Circle** formations), followed by HR recruitment and giving orders to your personal squad. Your first formal **Commander** appointment introduces the watchtower and the ALL → Defend order.

Tutorial progress belongs to the current character. Tutorials can be resumed or replayed; replay does not repeat rewards. Existing characters keep their saves. Drills do not count as formal mission wins and do not consume official troops or private squad resources.

#### Merit and appointments

Earn merit through Career combat contributions and race victories. Appointments use **merit earned during your current enlistment**, so spending available merit does not undo your eligibility or rank. Reaching a threshold makes you eligible; you must still **speak to the appropriate NPC and accept the appointment**.

| Rank | Merit required | Appointment |
| --- | --- | --- |
| Recruit | 0 | Starting rank |
| Soldier | 300 | Cavalry Captain |
| Veteran | 900 | Cavalry Captain |
| Captain | 5,000 | Cavalry Captain |
| Commander | 20,000 | Town Commander |

Commander unlocks T5 equipment and grants a faction-specific **T5 sword or axe** when appointed.

**Class roads.** At Captain and Commander you choose between two classes per faction. Your first appointment is free once your enlistment merit reaches the class threshold; you can later buy the other class with available merit and switch between unlocked classes for free. Heavy classes hit harder and take less damage but move more slowly, including on a mount.

| Tier | Roman | Viking | First appointment / second-class price |
| --- | --- | --- | --- |
| T4 Captain | Praetorian Captain | Varangian Captain | 5,000 merit |
| T4 Captain (heavy) | Centurion | Dragon Oathguard | 7,000 merit |
| T5 Commander | Roman Legate | Norse Warchief | 20,000 merit |
| T5 Commander (heavy) | Byzantine Cataphract | Ironblood Warlord | 30,000 merit |

#### Missions

Visit the **Sergeant** for missions. They are grouped by rank, and earlier tiers stay available after promotion. Missions no longer unlock in a chain: your rank opens a tier, and mounted missions only need a mount you own. Each mission card shows both sides' troop counts, the objective, and what you still need to do if you cannot accept it yet.

| Tab | Contents |
| --- | --- |
| Recruit | Four bandit hunts of rising difficulty and a Cavalry Sweep (needs a mount you own). |
| Soldier | Outpost Defense I–III, Cavalry Relief (needs a mount), **Iron Encounter**: hold a line with 100 allied lancers on the wings against 60 heavy cavalry, and **Siege Support** (see Town Siege below). |
| Veteran | Dread Outpost, Scout Hunters, Village Intercept, Outpost Assault, Spear Line Hunt, Tragedy of the Scouts (survive two minutes), **Iron Tide**: 400 defenders behind barricades against 100 heavy cavalry, and **Siege Vanguard** (see Town Siege below). |
| Captain | **Captain I–IV**: Patrol Command, Cavalry Command, Frontline Commander, and a 30-vs-30 Eagle Battle, plus **Steel Avalanche**: lead 30 heavy cavalry into 200 formed infantry, and **Siege Squad Command** (see Town Siege below). |
| Commander | **Commander I–VII** (see below). |
| 1v1 Duel | Duels, mounted circuit racing, and a replay of your enlistment journey (see below). |
| Arena Squad Trials | Same-culture team fights in the arena, one trial per rank (see below). |

| Commander mission | Objective |
| --- | --- |
| I · Sky Raid | Lead T4 Rangers on xongkoro against the enemy town and defeat 100 enemy-town personnel. |
| II · Operation Decapitation | Enter the enemy town with the former Commander and T4 cavalry; defeat the enemy's T5 Commander. |
| III · Outpost Last Stand | Deploy four infantry squads to hold the Outpost and defeat 100 enemy cavalry. |
| IV · Bridgehead Battle | Position eight infantry squads on the north bank, hold the stone bridge, and repel 300 enemy cavalry. Press `H` to skip the 3-minute preparation countdown early. |
| V · Town Siege | Defend your town's south gate against 920 attackers, four siege ramps, four gate testudos, archers, and a cavalry reserve. You have 3 minutes to prepare (`H` to skip); win by holding out for 15 minutes or by defeating every attacker first. Command the mobile reserve cavalry with `0` and up to 30 of your personal squad with `9`. |
| V · Full Siege | The same assault on all four gates at once: 3,680 attackers with 16 siege ramps. Each gate is held by two 200-strong squads, one on the wall and one behind the gate (`1` / `2` north, `3` / `4` south, `5` / `6` east, `7` / `8` west), with 200 reserve archers in town and a 100-soldier testudo at the Town Center. Same 3-minute preparation and 15-minute hold; `0` commands the 200 mobile cavalry and `9` your personal squad. |
| VI · Six Feline Cavalry | Lead 200 mounted Rangers on feline mounts against 300 horse cavalry. |
| VII · Iron Legion | Lead the same feline legion against 300 heavy cavalry. |

In both Commander V sieges you start mounted on your chosen mount.

**Town Siege for every rank.** Soldiers, Veterans and Captains can join the same south-gate siege from their own mission tab, then pick the defending squad they will fight with on the mission card:

| Mission | Rank | Squads to choose from | Preparation | Bonus objective (any one) |
| --- | --- | --- | --- | --- |
| Siege Support | Soldier | Wall archers, front ranged line or rear archers behind the gate, Town Center guard | 30 s | Land 10 arrows, deal 500 damage, or kill 2 enemies: +60 merit |
| Siege Vanguard | Veteran | Left / right wall testudo, gatehouse archers, left / right barricade testudo, mobile reserve cavalry (needs a mount you own), Town Center guard | 30 s | Land 20 arrows, deal 1,500 damage, or kill 5 enemies: +120 merit |
| Siege Squad Command | Captain | Any of the ten defending squads; you command it with `Q` | 60 s | With your squad and personal squad: kill 50 enemies, kill 20 cavalry, or deal 30,000 damage: +200 merit |

The whole siege is still fought to the end. The siege result and the bonus objective are settled separately, so you can earn the objective merit even if the town falls. Soldiers and Veterans do not command defenders, but anyone with an HR personal squad can bring it and command it with `Q`. These victories count for your own rank and do not count toward Commander retirement.

A results screen after every mission lists your kills, damage, and each part of the merit you earned.

**Prison break.** Losing Iron Encounter, Iron Tide or Iron Legion does not simply end the story: you and your fellow prisoners wake up in the captor's arena. Grab the rusty swords, break past the guards and get anyone through the opened gate to escape for bonus merit. The original battle still counts as a defeat.

#### Duels and arena trials

- **1v1 Duel:** pick a unit type, or fight **unarmed**, and challenge it from **T1 through T5**; at T4 / T5 you also choose the opponent's class. Each duel has five seconds of preparation and a 30-second fight limit (90 seconds unarmed); defeat a tier to unlock the next. T5 challenges pit you against the town's Commander, with the Captain as referee.
- **Arenas:** choose the **Roman Colosseum** or the **Viking Valhalla** hall for duels and trials. Press `Tab` in the arena to change equipment.
- **Arena Squad Trials (T1–T5):** fight alongside a team of your own culture against another squad, from 20 vs 15 at Recruit up to elite heavy T4 / T5 line-ups at Captain and Commander. Each trial needs only the matching rank. Fallen fighters just leave the match and recover afterward, so trials can be repeated for merit without losses.

**Combat skills and the outskirts:** improve **Unarmed, One-Handed, Two-Handed, Ranged, Mounted Impact, Blocking, and Armor Break**, each up to level 50 and each worth +1 HP per level. **Armor Break** lets part of the damage blocked by enemy shields or mount armor pass straight through (1% per level, up to 50%). The `Tab` skill panel shows every skill's level, XP, and current effect. Outside formal missions, town patrols, bandits, and hostile ground and eagle patrols can still meet and fight outside the walls.

#### Shops and mounts

Shops buy and sell weapons, shields, and mounts. Each item shows its price, how many you own, and how many are not yet assigned, and a disabled button says why you cannot buy it. Items equipped or assigned to soldiers cannot be sold; unequip them first. Weapon, shield and mount pages compare stats with what you have (for mounts: speed, health, armor, impact, and flight for the eagle). After buying, press `Tab` to equip or summon.

Ground mounts have no rank requirement: any rank can buy and ride them.

| Mount | Price (merit) |
| --- | --- |
| Military Horse | 200 |
| Black / White / Orange Cat, Corgi hero mounts | 4,000 |
| Serval / Caracal hero mounts | 6,000 |
| Armored Horse | 8,000 |
| Armored Snow Leopard | 9,000 |
| xongkoro giant eagle (Captain / Commander only, up to three) | 10,000 |

At Captain or Commander rank, visit the town's **Eagle Trainer** to buy xongkoro. Summon it in an open takeoff area, fly over the battlefield, attack with the eagle, or use ranged weapons from its back. Private eagles can take off and land vertically.

#### Your troops

- **Captain:** command a **30-person Town Command Squad** in town.
- **Commander:** command **eight official ground squads**, with an infantry squad and a cavalry squad for each of the north, south, east, and west gates. Native eagle patrols and watchtower archers defend autonomously.
- **Personal Squad:** at Captain or Commander, recruit up to **30 members** from the **HR Center** (with batch hiring for 1, 5, 10, 20, or fill-to-cap at once). Choose soldiers, T4 Captains of either class, and T4 Rangers; Commander rank also unlocks **T5 recruits of either class**. Any recruit can also be hired as **heavy cavalry** with the faction's heavy cavalry kit. Allocate weapons, shields (including one-click **bulk shield swap** in the `Tab` bag for both town and personal squads), and mounts from your stock. Press `Q`, select the personal squad (hotkey `9`), and order **Follow me** to deploy them; after returning to town, order **Dismiss** before you can refit, re-equip, or release them. **Releasing a member sends their current equipment away with them; it does not return to your inventory**, so unequip anything you want to keep first.
- **Personal squad skills:** members train the same seven combat skills as you. They gain skill XP in battle, credited when the mission is settled, but a level only goes up when you pay at the HR Center: leaving level *n* needs *n* × 100 XP, and raising a skill to level *n* costs *n* × 10 merit, up to level 50. In the `Tab` personal squad page, each member card can expand to show every skill's level, XP, and effect.
- **Civilian Squad:** as Commander in your own town, you can also order civilians and merchants when the group is available. Dismiss returns them to their normal duties.

Formal missions grant their own command authority and rosters. Check the command HUD for the troops assigned to you; in command mode, a cyan diamond marks every soldier who will receive your order. Equipment changes can be locked during missions; in peacetime, ask the HR officer to refit your Personal Squad or the Sergeant to refit eligible town squads.

#### Mounted circuit racing

Visit **Sergeant → 1v1 → Racing** for six races against the town's Commander. Arrive riding a living, available **ground mount that you own**; xongkoro cannot enter. Racing has no rank requirement.

Follow the Captain to the north gate, stay inside the marked start area through the **10-second countdown**, then head out through the north gate, around the **east → south → west** sides of the town, and back through the north gate. Follow all **five checkpoints**; cutting through the town prevents a legal finish. After entering a race, either racer can dismount, switch to another available ground mount, or continue on foot after their mount dies. The first legal finisher wins, including on foot. Both you and the Commander sprint in every race.

| Race | Opponent's mount | Victory merit |
| --- | --- | --- |
| I | Horse | 100 |
| II | Orange Cat | 400 |
| III | Corgi | 900 |
| IV | Armored Snow Leopard | 1,600 |
| V | Black or White Cat | 2,500 |
| VI | Serval or Caracal | 3,600 |

Race results and your best legal finish times are saved.

#### Retirement

After **10 Commander mission victories**, including at least one victory in Commander V **Town Siege** (the south-gate siege; Full Siege does not count), speak to the town's **Commander** and choose **Apply for retirement (申請退休)**. Finish any mission or race first and apply while the town is peaceful. Read the in-game confirmation before accepting, then follow the on-screen guide.

### LAN Co-op

Choose **LAN Co-op** on the main menu to play Career with up to **3 friends** (4 computers total) on the same WiFi or LAN.

- **Hosting and joining:** in the desktop app, creating a room automatically opens port `47820`; guests on the same WiFi see the room in the lobby list and click to join (manual IP entry stays as a fallback). In the browser, start the game with `npm run dev` and click Create Room: the dev server opens the hub itself and shows the address teammates should open (HTTPS pages block plain `ws://` LAN connections).
- **Shared sessions:** guests follow the host into the same Career Town, battlefields, arena duels (up to **4v1**), arena squad trials, mounted races (all players plus the Commander; the fastest legal finisher wins the reward), and prison break.
- **Characters and troops:** the host commands the official mission troops and its own HR personal squad; each guest fights with its own character, equipment, mount, and HR personal squad from its own save. A guest without a Career save first picks an expedition identity in the waiting room: **Fresh Recruit** (empty bag, no squad), **Fully Armed** (max-level Commander with the strongest gear, every mount, and 30 T5 heavy cavalry), or **Custom** (faction, gear, mounts, and a personal squad of any tier, role, and size).
- **Peaceful town services:** guests with their own Career save can use shops, stables, HR, appointments, and `Tab` equipment while the host's town is peaceful, and can borrow available stable horses.
- **Save isolation:** guests keep their own combat skill XP, mission merit, race rewards, and personal town service changes in their own save. The host's mission progress and town hostility or betrayal outcomes never overwrite a guest's save.

### Training Ground

Practice freely without spending merit, changing your Career progress, or earning combat XP.

- Try every weapon, shield, and mount (Horse, Armored Horse, the feline mounts, Corgi, and the xongkoro giant eagle).
- Test melee attacks and ranged shots on **0–100 m target dummies**, with a readout of your latest hit damage.
- Use the marked firing point and **125 m impact runway** to practice shooting and mounted charges.
- Open equipment with `Tab`; use **Refill** for supplies and **Reset Training** for a fresh setup.
- The `Esc` menu lets you switch between a normal warrior and the **T4 Shadow Warden Ranger**; changing character returns you to the starting point.

### Custom Battle

Create your own Viking vs Roman battle.

- In a ground battle, set **1–300 AI troops per side**, mixing infantry, archers, javelin troops, cavalry, and mounted archers. An aerial mode allows up to **50 eagle archers per side** (including you).
- Fight on one of **five maps**: the original field, the river bridge, the snowfield, or the Roman or Viking town.
- Configure each unit type from **T1 to T5**; every tier counts toward that side's AI total.
- Choose **Formation Battle** or **Scattered Battle**, and group your commands by **Preset** (unit type) or **Squad**.
- Pick your faction, weapons, shield, character, and mount, or enable **Spectator** to watch the AI fight. Player characters include standard T1–T3 soldiers and T4 / T5 heroes.
- In Squad grouping, organize up to **ten squads, with up to 50 troops each**, before starting.
- The player is an additional fighter outside the AI total. If you die, you can spectate the remaining battle; **REMATCH** replays the same setup.

### Defense Campaign

Choose **Roman Defense** or **Viking Defense** and defend your faction's outpost through **nine stages per faction**.

- Organize defenders into squads before deployment (you may add up to one T4 hero outside the normal limit; the player takes no defender slot). You have **60 seconds** to position them before the enemy assault begins.
- Defend the gate, walls, and ramparts against attackers and mobile siege ramps. **50 allied cavalry** arrive to reinforce you **120 seconds after the assault begins**.
- Eliminate all attackers to win immediately. If the player and all original defenders fall before the reinforcements arrive, defeat is locked even though the battle can continue in spectator mode.
- Winning unlocks the next stage. Roman and Viking progress are saved separately.

### Units & Weapons

Open **Units & Weapons** from the main menu to compare unit traits, combat stats, weapons, and shields before choosing a loadout.

## Army commands

Press **`Q`** to put the wheel in command mode, select a unit group or squad, and confirm with **Middle Mouse**. Select an order the same way. Press `Q` to close an order submenu or cancel placement; outside a submenu, it switches between command and weapon selection. The **backquote** key (<kbd>&#96;</kbd>) opens orders for **ALL** directly and also closes an open order submenu.

Keyboard shortcuts select targets directly. In **Preset grouping**:

| Key | Viking | Roman |
| --- | --- | --- |
| `1` | Veteran | Heavy Infantry |
| `2` | Spearman | Spearman |
| `3` | Archer | Archer |
| `4` | Sword Cavalry | Javelin Infantry |
| `5` | Lancer | Sword Cavalry |
| `6` | Mounted Archer | Lancer |
| `7` | — | Mounted Archer |
| <kbd>&#96;</kbd> | ALL | ALL |

In **Squad grouping**, `1`–`8` select the corresponding official squads. In the Commander's home town, `1` / `2` are north infantry / cavalry, `3` / `4` south, `5` / `6` east, and `7` / `8` west. Career uses `9` for your **Personal Squad** and `0` for the **Civilian Squad** when available. Mission squad assignments depend on the mission. Commands apply to troops under your authority; nearby allies do not automatically become yours to command.

After selecting a target:

| Key | Order | Effect |
| --- | --- | --- |
| `1` | Attack | Pursue and fight enemies |
| `2` | Charge | Pursue aggressively and sprint until stamina runs out (then switches to Attack; disabled for cavalry wedges) |
| `3` | Defend | Hold position and fight enemies within range |
| `4` | Formation | Open the formation submenu: **Gather** (`1`), battle formations (**Testudo** `2` / **Circle** `3` for melee infantry, or **Wedge** `2` for up to 50 cavalry), or **Disband** |
| `5` | Follow me | Follow the player, when offered for the selected troops |
| `6` | Dismiss | Return assigned troops, when offered for the selected troops |
| `Q` / <kbd>&#96;</kbd> | Back | Close the order submenu |

For **Formation**, choose **Gather** or a battle formation (**Testudo** and **Circle** reduce incoming damage while soldiers hold their seats; **Wedge** cavalry use **Attack** to charge through the enemy line and automatically regroup behind them), aim the crosshair at the ground, check the preview, then press `E`, Left Mouse, or Middle Mouse to confirm. Invalid or blocked positions cannot be confirmed; `Q` cancels placement.

## Saves

Career automatically saves your faction, appointed rank, unlocked classes, merit, equipment, mounts, combat skills, troops, duel and trial progression, race results and best times, and tutorial progress. Enter Career again to resume your saved progress. During an active Career mission, press `Esc` and choose **Save (`S`)** to manually save mid-mission progress; returning directly to the main menu does not auto-save and restarts the mission from the beginning next time. Campaign saves each faction's stage progression. Free Training Ground and ordinary Custom Battle do not advance Career.

Saves stay on the device. **Browser and desktop saves are separate and do not sync.** Desktop saves persist when you replace the app with a newer version. Clearing browser site data or the app's user data removes the corresponding saves. In **LAN Co-op**, each player's save stays isolated: guests play on an in-memory mirror of the host's world and save only their own character, skills, and earned rewards.

The game only reads saves written in its current format. v2.0.0 starts Career on a new save slot, so v1.x Career characters do not appear; their data is not converted or deleted. Custom Battle and Campaign setup screens also start from their defaults once, while Defense Campaign stage progress is kept.

## Model credits

The Nordic Warrior, Roman Statesman and Shadow Warden models were generated with [Meshy](https://www.meshy.ai/) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). SagaBurst adapts their rigs, skinning, cloth seams, animations, LODs and textures. Source hashes and modification details: [Nordic Warrior](public/models/characters/v2/viking-civilian/ATTRIBUTION.md), [Roman Statesman](public/models/characters/v2/roman-civilian/ATTRIBUTION.md), [Shadow Warden](public/models/characters/v2/maki-archer-t4/ATTRIBUTION.md). The ragged bandit body was also generated with Meshy under CC BY 4.0 ([credits](public/models/characters/v2/bandit/ATTRIBUTION.md)).

The following weapon models are used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/) and were re-scaled and re-oriented for SagaBurst's grips: [Paladin](https://sketchfab.com/3d-models/paladin-4f1c320f2cec49dc9bf38c6aad2d8ea9) sword by DJMaesen, [Paladin Shield](https://sketchfab.com/3d-models/paladin-shield-free-download-0ae0f62030ad48d88364b327b7cd3fc3) by Efarys ([details](public/models/weapons/paladin/ATTRIBUTION.md)), [Bow](https://sketchfab.com/3d-models/bow-ac9202b135f9479796be43735b7d9b24) by sujirour and [Spear](https://sketchfab.com/3d-models/spear-8aa85683b78d461995bd797bcebf0491) by Desmond.Ballantyne ([details](public/models/weapons/high-tier/ATTRIBUTION.md)).

These credits apply to those model assets; animation-source and other asset licenses are recorded in each asset folder's `ATTRIBUTION.md`.

## Audio credits

- `sagaburst_audio_pack_v3/sfx/sword_armor_hit.wav` is adapted from [Whoosh+Sword_Hit Armor.wav](https://freesound.org/people/marb7e/sounds/620355/) by marb7e (Patrick-Raul Babinsky), used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
- The other combat, movement, horn, alarm and interface recordings listed in [`public/audio/sfx`](public/audio/sfx/README.md#sources), [`sagaburst_audio_pack_v3`](sagaburst_audio_pack_v3/README.md), [`src/audio/assets`](src/audio/assets/README.md) and [`sagaburst_voice_pack_v1/sfx`](sagaburst_voice_pack_v1/README.md#sources) are edited from CC0 recordings; authors and links are in those files.
- The voices in `sagaburst_audio_pack_v3/commands`, `sagaburst_voice_pack_v1/mission` and `public/audio/career` were generated with ElevenLabs (elevenlabs.io).
