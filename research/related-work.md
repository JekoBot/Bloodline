# Bloodline – Review of Related Literature

- **Date:** 2026-12-08
- **Question:** What related literature (2016 or later) can the Bloodline proposal use for its RRL?
- **Live version:** https://claude.ai/artifact/Es6o4J4DxdjDMr8XX8QkXB

These sources are a starting set for the RRL chapter of the Bloodline proposal. Each one was found by web search and checked on its publisher, repository or index page. Citations are in APA 7.

**Date range:** every source was published in 2016 or later (within the last 10 years), and most are from 2021 onward.

Each entry is marked by how much was read:

- **Full text:** read in full.
- **Abstract:** only the abstract or summary was read.
- **Index:** the citation was confirmed on an index or reference list only.

Read a source in full before you quote its results. Bloodline is described here as `js/boss.js` and `js/party.js` implement it.

## Dynamic difficulty adjustment and adaptive game AI

Dynamic difficulty adjustment (DDA) is the established field Bloodline sits in. Recent DDA work mostly tunes the opponent toward a target, such as an even fight or a completion rate. Bloodline instead lets the enemy evolve against the player.

| Source | What it found | Use it for | Read |
| --- | --- | --- | --- |
| [Hintze et al. (2016)](https://link.springer.com/10.1007/978-3-319-31204-0_34) | Coevolved opponents and helper agents adjust difficulty on two separate axes. Player survival time differed across all four combinations of early and late generations. | The closest DDA work that uses evolution: difficulty comes from how far evolved the enemies are. | Full text |
| [Demediuk et al. (2017)](https://opus.lib.uts.edu.au/handle/10453/127485) | Four MCTS opponents in a fighting game aim for a zero health difference at the end of a fight. The proactive variant seemed more believable. | An adaptive opponent, and the trade-off between precise balancing and believability. | Abstract |
| [Zohaib (2018)](https://library.kab.ac.ug/Record/doaj-art-eebc686c384946248264b382a606b95d/Details) | Review of DDA approaches: real-time adjustment avoids both boredom and frustration. | A broad, open-access survey for background. | Abstract |
| [Mortazavi et al. (2024)](https://ouci.dntb.gov.ua/works/4MWoyDN9) | Systematic literature review of DDA approaches in video games. | The most recent review of the field. | Index |
| [Fuchs et al. (2024)](https://arxiv.org/pdf/2408.06818) | An imitation-learning agent copies the player, and a reinforcement-learning agent is trained to beat that copy. In a small 5-player test it was rated slightly above an MCTS baseline (7.0 vs 6.6). | An opponent that learns from this player's behaviour, close to Bloodline's guided mutation. Venue not confirmed; small sample. | Full text |
| [Lopes et al. (2025)](https://arxiv.org/html/2505.01351v2) | PRISMA review of 23 studies (2015–2025) on experience-driven adaptation loops. Telemetry and rule-based methods dominate, and few studies close the full loop. | Recent evidence that learning-based adaptation is still uncommon. Preprint. | Abstract |

**How Bloodline relates.** Like Hintze et al. (2016), Bloodline adapts difficulty through evolution. Unlike most DDA, it does not aim at a target win rate. The boss population is selected for fitness against the party, while `CONFIG.adapt` partly scales the boss to the party's stats.

## Evolutionary algorithms for game enemies

Evolving game behaviour with genetic algorithms is well established. A 2023 review finds GAs dominate every category, including NPC behaviour and difficulty adjustment. Recent work mostly evolves enemies toward a designer's target, with the designer choosing the result.

| Source | What it found | Use it for | Read |
| --- | --- | --- | --- |
| [Yannakakis & Togelius (2018)](https://link.springer.com/978-3-319-63518-7) | The standard textbook on AI in games. It covers playing games, generating content and modelling players. | Background definitions and framing for the whole chapter. | Index |
| [Risi & Togelius (2017)](https://researcher.itu.dk/p/en/research-outputs/neuroevolution-in-games-state-of-the-art-and-open-challenges) | Survey of neuroevolution in games: the role it plays, representations, fitness and open challenges. | Situating Bloodline's gene-vector representation against the neural-network alternative. | Abstract |
| [Paduraru & Paduraru (2019)](https://arxiv.org/pdf/1909.04368) | A GA evolves behaviour-tree enemies into Easy, Medium and Hard classes using metric ranges; the evolved agents also found bugs. | GA over behaviour genomes, with crossover, mutation and selection on in-game metrics. | Full text |
| [Partlan et al. (2022)](https://arxiv.org/pdf/2209.01020) | EvolvingBehavior evolves NPC behaviour trees in Unreal Engine with tournament selection, elitism, crossover and mutation. The designer sets the fitness and picks the result. | The same GA operators as Bloodline's boss. A contrast too: there the designer selects, in Bloodline the fight does. | Full text |
| [Viana et al. (2022)](https://ar5iv.labs.arxiv.org/html/2202.09615) | MAP-Elites evolves a diverse set of enemies by movement and weapon type, toward a target difficulty. Players rated them as easy, medium or hard. | Diversity in evolved enemies, which supports the boss's population (`populationSize` 6) and its traits. Preprint. | Abstract |
| [Armanto et al. (2023)](https://kinetik.umm.ac.id/index.php/kinetik/article/download/1714/124124351) | Systematic review of evolutionary algorithms in games (content, difficulty, NPC behaviour, AI players). Genetic algorithms dominate nearly every category. | Evidence that GAs are the standard choice for game behaviour. Published in an Indonesian journal, which helps for a local review. | Full text |

**How Bloodline relates.** Bloodline's boss is a population of gene vectors (aggression, targeting, skill use and more). It is evolved by tournament selection, uniform crossover, elitism and Gaussian mutation in `BL.Boss.evolve`. Unlike the target-difficulty systems above, its fitness rewards beating this particular party. Guided mutation also biases the mutation toward counters to what it observed in the last fight.

## Coevolution and interactive evolution

Bloodline combines two evolutionary ideas. The boss and the party coevolve against each other, and the player acts as the selection operator for the party.

| Source | What it found | Use it for | Read |
| --- | --- | --- | --- |
| [de Araújo & de França (2016)](https://arxiv.org/pdf/1604.00644) | EvoMan, a framework based on Mega Man II boss fights. When the player agent and the bosses coevolved, some fights showed arms-race dynamics; other bosses were never beaten. | The closest game setting: coevolving a player against bosses. It also shows that an arms race is not guaranteed. | Full text |
| [de França et al. (2019)](https://arxiv.org/pdf/1912.10445) | The EvoMan competition, which includes a coevolution mode where enemies grow harder over time. | A benchmark you could cite for evaluating an evolving boss. | Abstract |
| [Elfeky et al. (2021)](https://doi.org/10.1109/ACCESS.2021.3115768) | Systematic review of coevolution in real-time strategy games. | A recent review that shows coevolution is an active approach for game AI. | Index |
| [Benford & Lehre (2025)](https://proceedings.neurips.cc/paper_files/paper/2025/hash/6f4b6b22cabb6e606471229e5de4b6a1-Abstract-Conference.html) | Runtime analysis on combinatorial games. Playing against diverse and challenging opponents speeds up coevolution. | Theory for keeping a diverse boss population rather than one strongest pattern. | Abstract |
| [Lanzi & Loiacono (2023)](https://arxiv.org/abs/2303.02155) | An interactive GA for game design: users give feedback that selects designs, which are then recombined and mutated by language models. | A recent interactive GA in which people are the selection step, as on Bloodline's breeding screen. | Abstract |
| [Sfikas et al. (2023)](https://doi.org/10.1145/3583133.3590616) | Interactive quality diversity: the user picks a favourite from four options, and evolution recentres on that region. | A model of player-steered evolution with small, repeated choices. | Full text |

**How Bloodline relates.** Bloodline runs two GAs that face each other. The party is evolved by the player choosing parents (interactive), and the boss is evolved automatically against that party (competitive). EvoMan (de Araújo & de França, 2016) shows that an arms race between a player and bosses can stall. The arms-race chart logged by `js/report.js` is how Bloodline can check whether it does.

## Player experience with adaptive enemies

These sources explain why an adapting enemy should feel better to play than a fixed one, and what to watch for.

| Source | What it found | Use it for | Read |
| --- | --- | --- | --- |
| [Denisova & Cairns (2019)](https://eprints.whiterose.ac.uk/139704) | Players told that a game adapts felt more immersed, whether or not it actually adapted. | A confound to control for: tell both groups the same thing about adaptation in any comparison. | Abstract |
| [Sweetser Kyburz (2020)](https://openresearch-repository.anu.edu.au/items/7c1da302-bcb8-444c-acf1-adbb10503309) | Reviews 200+ uses of the GameFlow model of enjoyment over 15 years, across many genres and platforms. | The current reference for flow-based enjoyment: challenge has to keep pace with skill. | Abstract |
| [Robb & Zhang (2022)](https://actaludologica.com/wp-content/uploads/2022/06/AL_2022-5-1_Study-1_Robb-Zhang.pdf) | In a controlled experiment with 221 players, performance-based DDA raised scores. Flow, enjoyment, challenge and anxiety did not differ from constant or rising difficulty. | An honest counterpoint: adapting does not automatically improve experience, so it has to be measured. | Full text |
| [Kosch et al. (2022)](https://arxiv.org/pdf/2204.04935) | Telling 469 participants an adaptive AI adjusted difficulty raised their expectations, even though it never changed. | Why a study of the evolving boss needs a placebo-style control and expectation measures. | Full text |

**How Bloodline relates.** Bloodline makes adaptation visible on purpose, through scouting, the boss evolution view and the arms-race chart. Denisova and Cairns (2019) show that awareness alone can lift immersion, so any experiment should keep what players are told equal across conditions.

## Evaluation instruments

A validated questionnaire covers player experience, and the game's own logs cover adaptation.

| Instrument | What it measures | Use it for | Read |
| --- | --- | --- | --- |
| [Player Experience Inventory, PXI (Vanden Abeele et al., 2020)](https://lirias.kuleuven.be/2947937) | A validated player-experience questionnaire built on Means-End theory, linking game design to player experience. | The main questionnaire for comparing the evolving boss with a fixed boss. | Index |
| [miniPXI (Haider et al., 2022)](https://doi.org/10.1145/3549507) | An 11-item short form of the PXI, one item per construct. It was tested with 628 players; validity was confirmed for 9 of 11 constructs. | A quick questionnaire to give after each playtest session. | Abstract |
| [Law et al. (2018)](https://doi.org/10.1145/3242671.3242683) | A systematic review and validation of the Game Experience Questionnaire (GEQ), with implications for how it is cited and reported. | Read it if your adviser prefers the GEQ: it shows how to report it properly. | Index |
| [Kosch et al. (2022)](https://arxiv.org/pdf/2204.04935) | Recommends placebo controls and measuring expectations before and after use. | The study-design rule for comparing the evolving and fixed boss. | Full text |

**Measures Bloodline already logs.** The history and report record each fight's result and duration, who died, which boss skills were used, and the party's and boss's fitness over time (the arms race). Two research questions follow from these logs:

1. Does boss fitness rise against a fixed party?
2. Does it keep pace with a party that improves?

Pair these with a miniPXI or PXI comparison of the evolving boss against a non-evolving boss, with both groups told the same thing about adaptation.

## The gap Bloodline addresses

The sources above support a careful gap statement. Each piece of Bloodline has precedent, but the combination is less studied:

- **Adapting enemies** are well studied, but mostly as difficulty tuning toward a target (Demediuk et al., 2017; Fuchs et al., 2024; Viana et al., 2022).
- **Evolved enemies** are common, but the designer usually sets the target or picks the result (Paduraru & Paduraru, 2019; Partlan et al., 2022).
- **Coevolution** with bosses (de Araújo & de França, 2016) and **interactive evolution** (Lanzi & Loiacono, 2023; Sfikas et al., 2023) exist, but mostly separately.
- Recent reviews still find learning-based adaptation uncommon (Lopes et al., 2025).

Suggested wording: "In the literature reviewed, adaptive enemies were mostly tuned toward a target difficulty. We found few examples of an enemy population that coevolves with a player-bred party, where the player acts as the selection operator. Bloodline explores this combination."

Do not write "no one has done this". Before the final draft, run these searches on Google Scholar and IEEE Xplore:

- "coevolution" + "player" + "boss"
- "interactive genetic algorithm" + "enemy"
- "adaptive boss" + "genetic algorithm"

## References

Armanto, H., Rosyid, H. A., Muladi, & Gunawan. (2023). Evolutionary algorithm in game – A systematic review. *Kinetik: Game Technology, Information System, Computer Network, Computing, Electronics, and Control, 8*(2), 599–606. https://doi.org/10.22219/kinetik.v8i2.1714

Benford, A., & Lehre, P. K. (2025). Why playing against diverse and challenging opponents speeds up coevolution: A theoretical analysis on combinatorial games. In *Advances in Neural Information Processing Systems 38 (NeurIPS 2025)*. https://proceedings.neurips.cc/paper_files/paper/2025/hash/6f4b6b22cabb6e606471229e5de4b6a1-Abstract-Conference.html

de Araújo, K. S. M., & de França, F. O. (2016). *An electronic-game framework for evaluating coevolutionary algorithms* (arXiv:1604.00644) [Preprint]. arXiv. https://arxiv.org/abs/1604.00644 *(English translation of a 2015 CBIC paper in Portuguese)*

de França, F. O., Fantinato, D., Miras, K., Eiben, A. E., & Vargas, P. A. (2019). *EvoMan: Game-playing competition* (arXiv:1912.10445) [Preprint]. arXiv. https://arxiv.org/abs/1912.10445

Demediuk, S., Tamassia, M., Raffe, W. L., Zambetta, F., Li, X., & Mueller, F. (2017). Monte Carlo tree search based algorithms for dynamic difficulty adjustment. In *2017 IEEE Conference on Computational Intelligence and Games (CIG)* (pp. 53–59). IEEE. https://doi.org/10.1109/CIG.2017.8080415

Denisova, A., & Cairns, P. (2019). Player experience and deceptive expectations of difficulty adaptation in digital games. *Entertainment Computing*, 56–68. https://doi.org/10.1016/j.entcom.2018.12.001 *(volume not confirmed)*

Elfeky, E. Z., Elsayed, S., Marsh, L., Essam, D., Cochrane, M., Sims, B., & Sarker, R. (2021). A systematic review of coevolution in real-time strategy games. *IEEE Access, 9*, 136647–136665. https://doi.org/10.1109/ACCESS.2021.3115768

Fuchs, R., Gieseke, R., & Dockhorn, A. (2024). *Personalized dynamic difficulty adjustment – Imitation learning meets reinforcement learning* (arXiv:2408.06818) [Preprint]. arXiv. https://arxiv.org/abs/2408.06818 *(IEEE venue not confirmed)*

Haider, A., Harteveld, C., Johnson, D., Birk, M. V., Mandryk, R. L., Seif El-Nasr, M., Nacke, L. E., Gerling, K., & Vanden Abeele, V. (2022). miniPXI: Development and validation of an eleven-item measure of the Player Experience Inventory. *Proceedings of the ACM on Human-Computer Interaction, 6*(CHI PLAY), Article 244, 1–26. https://doi.org/10.1145/3549507

Hintze, A., Olson, R. S., & Lehman, J. (2016). Orthogonally evolved AI to improve difficulty adjustment in video games. In G. Squillero & P. Burelli (Eds.), *Applications of Evolutionary Computation: EvoApplications 2016* (Lecture Notes in Computer Science, Vol. 9597). Springer. https://doi.org/10.1007/978-3-319-31204-0_34 *(pages not confirmed)*

Kosch, T., Welsch, R., Chuang, L., & Schmidt, A. (2022). The placebo effect of artificial intelligence in human-computer interaction. *ACM Transactions on Computer-Human Interaction*. https://doi.org/10.1145/3529225 *(volume and issue not confirmed)*

Lanzi, P. L., & Loiacono, D. (2023). ChatGPT and other large language models as evolutionary engines for online interactive collaborative game design. In *Proceedings of the Genetic and Evolutionary Computation Conference (GECCO '23)*. ACM. https://doi.org/10.1145/3583131.3590351 *(pages not confirmed)*

Law, E. L.-C., Brühlmann, F., & Mekler, E. D. (2018). Systematic review and validation of the Game Experience Questionnaire (GEQ): Implications for citation and reporting practice. In *Proceedings of the 2018 Annual Symposium on Computer-Human Interaction in Play (CHI PLAY '18)* (pp. 257–270). ACM. https://doi.org/10.1145/3242671.3242683

Lopes, P., Fachada, N., & Fonseca, M. (2025). *Closing the loop in affect-driven game adaptation: A systematic review* (arXiv:2505.01351) [Preprint]. arXiv. https://arxiv.org/abs/2505.01351

Mortazavi, F., Moradi, H., & Vahabie, A.-H. (2024). Dynamic difficulty adjustment approaches in video games: A systematic literature review. *Multimedia Tools and Applications*. https://doi.org/10.1007/s11042-024-18768-x

Paduraru, C., & Paduraru, M. (2019). Automatic difficulty management and testing in games using a framework based on behavior trees and genetic algorithms. In *2019 24th International Conference on Engineering of Complex Computer Systems (ICECCS)* (pp. 170–179). IEEE. https://doi.org/10.1109/ICECCS.2019.00026

Partlan, N., Soto, L., Howe, J., Shrivastava, S., Seif El-Nasr, M., & Marsella, S. (2022). EvolvingBehavior: Towards co-creative evolution of behavior trees for game NPCs. In *Proceedings of the 17th International Conference on the Foundations of Digital Games (FDG '22)*. ACM. https://doi.org/10.1145/3555858.3555896

Risi, S., & Togelius, J. (2017). Neuroevolution in games: State of the art and open challenges. *IEEE Transactions on Computational Intelligence and AI in Games, 9*(1), 25–41. https://doi.org/10.1109/TCIAIG.2015.2494596 *(online first 2015)*

Robb, N., & Zhang, B. (2022). Performance-based dynamic difficulty adjustment and player experience in a 2D digital game: A controlled experiment. *Acta Ludologica, 5*(1). https://actaludologica.com/wp-content/uploads/2022/06/AL_2022-5-1_Study-1_Robb-Zhang.pdf *(pages and DOI not confirmed)*

Sfikas, K., Liapis, A., & Yannakakis, G. N. (2023). Controllable exploration of a design space via interactive quality diversity. In *Proceedings of the Companion Conference on Genetic and Evolutionary Computation (GECCO '23 Companion)* (pp. 167–170). ACM. https://doi.org/10.1145/3583133.3590616

Sweetser Kyburz, P. (2020). GameFlow 2020: 15 years of a model of player enjoyment. In *Proceedings of the 32nd Australian Conference on Human-Computer Interaction (OzCHI '20)*. ACM. https://doi.org/10.1145/3441000.3441048

Vanden Abeele, V., Spiel, K., Nacke, L., Johnson, D., & Gerling, K. (2020). Development and validation of the Player Experience Inventory: A scale to measure player experiences at the level of functional and psychological consequences. *International Journal of Human-Computer Studies, 135*. https://lirias.kuleuven.be/2947937 *(title, article number and DOI not confirmed on the index page)*

Viana, B. M. F., Pereira, L. T., & Toledo, C. F. M. (2022). *Illuminating the space of enemies through MAP-Elites* (arXiv:2202.09615) [Preprint]. arXiv. https://arxiv.org/abs/2202.09615

Yannakakis, G. N., & Togelius, J. (2018). *Artificial intelligence and games*. Springer. https://link.springer.com/978-3-319-63518-7

Zohaib, M. (2018). Dynamic difficulty adjustment (DDA) in computer games: A review. *Advances in Human-Computer Interaction, 2018*, Article 5681652. https://doi.org/10.1155/2018/5681652
