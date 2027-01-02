# How Astra built the Magic Tower AI I couldn’t write ten years ago

[简体中文](ARTICLE.md) · [Original post on Zhihu (Chinese)](https://zhuanlan.zhihu.com/p/2121204369081357900) · [MotaPlan](README.en.md)

## TL;DR

Ten years ago, I tried to write an AI for *Magic Tower*. My hand-coded solver couldn’t even reach the 10th floor. Recently, I made a wish to GPT-6.3 Astra. Two days and 400+ iterations later, it had built an AI that could optimize for eight different goals and place on several community leaderboards.

GPT wrote the solver. The solver plays without GPT.

![v22 barely reached floor 11 with 2 HP. v182 won with 8,095 HP. v392 finished with 23,883 HP.](climb.svg)

Along the way, GPT kept coming up with hypotheses, designing experiments, and proving itself wrong. Once it backtracked hundreds of actions because it was 6 HP short. Another time, the key to earning more gold was to accept a route that earned *less* gold first. It was doing research inside Magic Tower.

## The game I grew up with

Magic Tower was one of my favorite games as a kid. It might have been the first classic RPG I ever played.

Here’s what makes it so good. If you’re greedy like me, you start by putting your stat upgrades into defense. Think of all the HP you’ll save! Then, a few floors later, you meet a monster whose defense you can’t even scratch. Suddenly you’re reconsidering a shopping decision you made two hours ago.

You make dozens of little decisions about how to spend your resources, shaving a bit off the cost of your route here and there. Then you hit a point where you have to throw the whole plan out and start over. It’s maddening. I loved it.

Ten years ago, I started wondering: how would I write an AI for this game?

Back when I had to write it all by hand, that seemed out of reach. Beating Magic Tower takes thousands of reasonably good decisions. With a search tree or even dynamic programming over compressed states, I could only see a few moves ahead.

I gave it a shot. I didn’t make it to floor 10.

The rules were too complicated for me to write a good evaluation function. This wasn’t Tetris, where a few simple algorithms could give me the features I needed.

What about reinforcement learning? That still sounded like an enormous design job. I might need a separate model for every few floors, plus a pile of handcrafted features and carefully designed rewards.

And suppose it worked. What if all I got was a model that had memorized a sequence of ten thousand moves, with no way for me to understand why it made any of them?

So I shelved the idea.

## Making a wish

Recently, I started following how frontier models play games, and I decided to give the problem another shot. What kind of AI could GPT-6.3 Astra build for the classic 50-floor version of Magic Tower?

I asked it to build a system that could beat the game while optimizing for any one of eight goals. No replaying a memorized route, and as little hardcoding as possible.

Six goals came from the community: finish with the most HP, attack, defense, yellow keys, or gold, or kill as few monsters as possible. I made up two more: take the fewest steps, and leave as many slimes alive as possible.

The development loop was simple. GPT wrote an algorithm, watched how the game played out, drew some lessons, and wrote a better algorithm.

GPT’s first idea was much like mine: write a few heuristics and search ahead. After nearly two hours of tinkering, it finally reached floor 11.

With 2 HP left.

I watched it grind away for hours. Version 182 found the first winning route, finishing with 8,095 HP. By around version 400, it was finishing with over 20,000 HP. Here’s [how the final algorithm works](docs/classic.en.md#core-algorithm).

These were the results for the True Ending in Pure Mode when I wrote this. The best human players were still well ahead on the popular objectives. On less conventional ones, like leaving monsters alive, the solver did pretty well.

| Objective | GPT’s solver | Community record | Community rank |
| :--- | ---: | ---: | :--- |
| HP remaining ↑ | 23,883 | 41,656 | Outside top 5 |
| Attack ↑ | 437 | 523 | Outside top 5 |
| Defense ↑ | 587 | 655 | Tied for 5th |
| Yellow keys remaining ↑ | 17 | 57 | Tied for 3rd |
| Gold remaining ↑ | 8,209 | 16,988 | 3rd |
| Monsters left alive ↑ | 113 | 214 | 2nd |
| Slimes left alive ↑ | 28 | No leaderboard | — |
| Steps taken ↓ | 8,071 | No leaderboard | — |

### How the solver works

MotaPlan combines graph search, policy extraction, and local optimization. A breadth-first search finds all the tiles the hero can safely reach. That lets the planner reason about **what to do next** (fight, open a door, trade, use an item) instead of which direction to walk on each turn.

It greedily picks up resources when there’s no risk. For everything else, it ranks candidate actions with heuristics and uses a shared decision tree to decide which ones to accept. The tree learns local rules from winning plans that the solver itself generated and optimized. It considers the hero’s stats, resources on hand, combat costs, map structure, and the current objective.

At runtime, the agent starts a fresh game and recomputes the reachable area and candidate actions after every interaction. All eight objectives use the same decision logic. The goal is an input to the tree, so changing it changes which actions the tree favors. To save steps, the solver can also replace stretches of a route with shorter ones that leave the game in an equivalent state. Finally, it replays the result in the original game.

| Component | Approach |
| :--- | :--- |
| Map reachability | Breadth-first search (BFS) |
| Action space reduction | Generate interactions at the boundary of the reachable area |
| Combat prediction | Simulate the exact game rules |
| Action selection | CART decision tree |
| Multiple objectives | Goal-conditioned policy |
| Item use | Try the item on a copy of the simulator first |
| Route optimization | Local changes that preserve game-state equivalence |
| Verification | Replay in the original game with Playwright |

### Astra’s own assessment

> As a Magic Tower player, MotaPlan is good enough to place on several specialized leaderboards. It’s well past the point of just being able to beat the game.
>
> As an AI research project, it’s done a nice job of abstracting actions, learning from demonstrations, and executing reliably over a long game. But it hasn’t shown that it can solve the hardest part: independently discovering a better plan for allocating resources across the entire game than the best human players can.

## What GPT figured out along the way

So is it still memorizing the game? In a sense, yes.

Human players have to scout ahead and remember things too. If you haven’t seen the later floors, there could always be a monster up there that invalidates every decision you’ve made so far.

GPT’s decision tree doesn’t read the current step number. It doesn’t directly read the floor, row, or column either. It chooses what to do next based on the local map, the hero’s stats, and the resources available.

What I found most interesting was watching GPT discover things about the game and change its algorithms in response. Here are a few entries from the development log.

| Version | What GPT learned | How it changed the algorithm |
| :--- | :--- | :--- |
| Around v22 | Don’t drink every potion you see. You just need enough HP to survive. | It turned potion selection into a knapsack problem. Before a fight, it used dynamic programming to find a combination that would just keep the hero alive. |
| v43 | Having money and keys doesn’t mean you’re making progress. | Its value model preferred having two blue keys and no sword to having the sword. It removed temporary resources from the features and assessed progress using permanent upgrades and abilities unlocked through the story. |
| v107 | Two identical monsters can be very different choices. | The model gave two fights exactly the same score. Adding four actions of local lookahead revealed that one fight opened a path to four yellow keys. |
| v108 | The fight you can’t win now may have been decided a dozen upgrades ago. | It fixed the times and locations of the last 11 shop visits, then considered all 177,147 ways to spend them on attack, defense, or HP. |
| v115–116 | Being able to reach a piece of equipment doesn’t mean you can get back out. | Picking up a shield cut off the escape route. It added a check for a safe path out after triggering an event. |
| v167 | Which floor gives you the most value from an earthquake scroll? | Instead of picking a floor in advance, it compared the effects of using the scroll on all 47 reachable floors. |
| v177–179 | A potion you grabbed dozens of floors ago might keep you from getting home. | After getting the down-floor device, it was a yellow key short for the return trip. It went back and skipped doors it had opened just for potions. That left it 59 gold short, so it had to reroute the supply run too. |
| v192 | Sometimes a yellow key is worth 3,000 HP. | It saved a yellow key for a door leading to supplies, beat a Dark Knight without taking damage, and picked up three blue potions. Final HP rose from 9,595 to 12,595. |
| v207 | Why sell keys when you can use them to make money? | It compared keeping the keys, selling them, and spending them to collect loot. Selling two yellow keys paid 200 gold. Opening doors with them earned 240. |
| v380 | Sometimes you’re just 14 gold away from an incredible route. | A detour for a shield left it 14 gold short on a later trade. Moving a Slime King fight earlier fixed the shortfall. The new route finished with 5,276 more HP. |
| v383–384 | To finish with more gold, first accept a route with less. | A detour cost 80 gold but gained 6,898 HP. It kept the branch and reworked the upgrades, found it could skip an attack purchase, and ended up 1,260 gold ahead. |
| v386 | Even 6 HP is worth backtracking hundreds of actions for. | Switching one defense purchase to attack left the hero 6 HP short of surviving a fight. Moving a percentage-based blessing 222 actions earlier kept the hero alive and improved final attack. |
| v388 | The best route so far may not be the best one to improve. | Nothing worked on the route with 15 yellow keys. It went back to a route with just 14, changed how it got the shield and what it bought, and finished with 17. |
| v392 | Picking up a potion later can leave you with more HP. | Of 2,141 route changes it tried, it accepted just one: delaying a red potion by 110 actions. That was worth 150 HP. |
| v400 | Of course you should save a percentage bonus for later. Assuming you live that long. | Getting holy water early kept the hero alive without the early blessing. It delayed the blessing until after the last shop visit. Attack rose from 430 to 437. |
| v404 | To spare a skeleton, sell a key and pick up another one somewhere else. | The logs showed 53 recovery attempts getting stuck at the same yellow door. It added a way to pick up replacement keys after a sale, broke 100 surviving monsters for the first time, and ended the round at 113. |

### The time GPT changed its mind

Take a closer look at what happened between v386 and v400.

**First, GPT figured out that it should take the blessing earlier.**

The blessing increases your stats by a percentage. The higher your stats when you claim it, the more you gain. In theory, you want to wait as long as possible.

But when GPT tried spending one shop visit on attack instead of defense, the hero died midway through the run. Just 6 HP short.

So it tried taking the blessing earlier.

Out of 1,343 tests, only one change made the cut: take the blessing 222 actions earlier. The hero survived and finished with 430 attack.

**Then GPT figured out that it should take the blessing later.**

It kept digging and found another way to survive that fight: drink the holy water earlier.

Now it didn’t need the early blessing. It could wait until after the very last shop visit to claim it, finishing with 437 attack.

There you go. Research inside Magic Tower.

## A few closing thoughts

So far, this has mostly been an experiment in what an agent can engineer, much like @Trinkle’s *Beating Neural Nets with Code*, which sparked a lot of discussion recently.

I think this makes a great playground. For instance, we could hardcode a piece of advice from an expert player and see what it does to the scores across all the leaderboards. How does “buy attack twice in both zones 2 and 4” compare with “buy attack twice in zone 2, then put everything into defense in zone 4”?

### Development timeline

| Version | What GPT was doing |
| :--- | :--- |
| v2 | Tried a hand-written evaluation function and search. |
| v8 | Trained a decision tree with 90% top-3 accuracy. Still couldn’t beat the game. |
| v22 | Reached floor 11 with 2 HP left. |
| v43 | Discovered that its value function thought having no sword was better than having one. |
| v106 | Reached floor 36, out of all three colors of keys. |
| v108 | Revisited the last 11 shop visits and considered 177,147 upgrade combinations. |
| v177 | Almost beat the game. One yellow key short. |
| v182 | Beat the game for the first time, with 8,095 HP left. |
| v331 | Froze the entire algorithm for the first time and let it play independently from a fresh start. It won. |
| v392 | Reached 23,883 HP. |
| v405 | Left 113 monsters alive, including 28 slimes. |
| v437 | Distilled a single decision tree to handle all eight goals. |

If we really wanted to climb the leaderboards, we could start from the best human routes and brute-force improvements. I haven’t tried that yet.

What I find fun is that I actually got the AI I’d wanted all those years ago, built from simple algorithms with very little hardcoding. GPT didn’t know more about basic algorithms than I did. But it did in two days what might have taken me months of programming.

The limits of heuristics are pretty clear here, too. Heuristics are good at exploiting patterns we already know. Neural networks are good at discovering patterns we don’t know how to describe. I still think neural networks are more fundamental.

And a sufficiently powerful neural network can itself be a system for designing specialized heuristics.

For now, I think relatively few real-world problems yield to heuristics alone. Games give us a few more to play with.
