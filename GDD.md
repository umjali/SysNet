# SysNet — Game Design Document (GDD v1.0)

> **Foco:** Playtest de 5 jogadores via Web App Mobile-First (PWA).  
> **Fantasia:** Invasão tática de redes em celular — começa assíncrono e fica cada vez mais sincronizado conforme os jogadores evoluem.

---

## 1. Nomenclaturas Oficiais
- **Vetor de Ataque:** O jogador que inicia a invasão.
- **Firewall:** O jogador que defende a própria rede (em modo Automático ou Manual ao vivo).
- **Vetores (Métodos):**
  - `BRUTE` — Agressivo e rápido (`0.80×` ETA), alto risco de Trace. Forte contra `IDS`, fraco contra `BLOQUEIO`.
  - `EXPLOIT` — Cirúrgico (`1.00×` ETA), risco médio. Forte contra `BLOQUEIO`, fraco contra `HONEYPOT`.
  - `STEALTH` — Silencioso (`1.25×` ETA), atrasa o alerta ao Firewall em `6s`. Forte contra `HONEYPOT`, fraco contra `IDS`.
- **Módulos do Firewall:**
  - `BLOQUEIO` (counter de `BRUTE`)
  - `HONEYPOT` (counter de `EXPLOIT`)
  - `IDS` (counter de `STEALTH`)

---

## 2. Direção Visual (Monocromático + Anti-Clutter)
- **Modo Neutro (Hub, Rede, Upgrades, Ranking, Recon):** 100% monocromático (`#07090C` fundo, `#0F131A` superfície, `#232A35` bordas, `#F2F5F8` texto, `#7E8898` secundário). Zero barras decorativas ou ruído visual.
- **Modo Vetor de Ataque:** Base monocromática + acento único **Ciano (`#00E5FF`)**.
- **Modo Firewall (Alerta / Manual / Firewall Ao Vivo):** Base monocromática + acento único **Vermelho (`#FF3B30`)**.

---

## 3. Combate por ETA Dinâmico (Anti-Spam)
Não há cliques repetitivos para encher barra. O centro da partida é o **Relógio de Penetração (ETA)** manipulado por preparo e decisões com cooldown:

### 3.1 Preparo (Recon)
- **Scan Rápido (Grátis):** Mostra Tier, defesa estimada e recompensa.
- **Recon Profundo (`20 CR`):** Revela o módulo padrão do alvo e reduz em **-15%** o ETA inicial.

### 3.2 Fórmula do ETA Base
$$\text{ETA}_{\text{base}} = \text{clamp}(28 + \text{defLevel} \times 5 - \text{atkLevel} \times 3,\; 14,\; 75) \times \text{FatorVetor}$$
*(onde `BRUTE = 0.80`, `EXPLOIT = 1.00`, `STEALTH = 1.25`).*

### 3.3 Ações com Cooldown (Execução)
- **Vetor de Ataque:**
  - `PIVOTAR` (`2 RAM`, cooldown `6s`): Troca o vetor no meio da invasão (`+4s` no ETA imediato para reestabelecer rota).
  - `MARCHA (GEAR)` (`1 RAM`, cooldown `5s`): O jogador escolhe diretamente para qual marcha trocar: `G1 MASCARAR` (`0.6×` velocidade, `0.4×` Trace), `G2 PADRÃO` (`1.0×`) ou `G3 ESCALONAR` (`1.6×` velocidade, `1.8×` Trace).
  - `BLEFE` (`1 RAM`, cooldown `8s`): Envia uma pista falsa para o sensor do Firewall por `8s` para induzi-lo a ativar o módulo errado.
  - `ABORTAR` (`0 RAM`): Canalização de **`3s`** apagando logs; se concluir antes de `Trace = 100%`, foge sem perder `REP`.
- **Firewall Manual:**
  - `RECONFIGURAR MÓDULO` (`BLOQUEIO` / `HONEYPOT` / `IDS`, lock `5s`): Se acertar o counter do vetor atual, desacelera a penetração e empurra `+3s` no ETA.
  - `TARPIT` (`2 RAM`, cooldown `9s`): Injeta latência direta (`+10s` no ETA).
  - `FOCO TRACE` (`2 RAM`, cooldown `8s`): Dobra a taxa de Trace por `6s`.

### 3.4 Resolução (CAI Automático vs. Manual)
- **100% Penetração = Vitória Garantida:** Tanto contra o **CAI Automático** quanto contra o **Firewall Manual**, se o **Vetor de Ataque** levar a Penetração a `100%` (`ETA → 0`) antes do `Trace → 100%`, ele vence sem rolagem aleatória no final.
- **CAI Automático (Defesa sem resposta):** Quando o defensor não responde (ou delega), o **CAI Automático** assume o combate em tempo real usando o nível **`caiLevel`** (escala a velocidade do Trace e libera até 3 ações automáticas de `TARPIT` ou `FOCO TRACE` conforme a estratégia escolhida).
- **Manual (Ao Vivo):**
  - `ETA → 0` vence o **Vetor de Ataque** (`+REP`, `+CR`).
  - `Trace → 100%` vence o **Firewall** (`+REP` bônus + assinatura de IP para **Contra-ataque**).

---

## 4. Progressão Linear & Balança de Tier
- **Tier Automático:** Soma dos níveis nas 4 trilhas (`atkLevel + defLevel + sysLevel + caiLevel`):
  - **Tier 1 (Básico):** Soma `4–9`
  - **Tier 2 (Tático):** Soma `10–16`
  - **Tier 3 (Sincronizado):** Soma `17+`
- **Consequência de Build:** Subir apenas `Vetor de Ataque` sobe seu Tier, mas deixa seu `Firewall` e `CAI Automático` fracos.
- **Trilhas Lineares:**
  1. **Vetor de Ataque:** Reduz ETA base e desbloqueia `STEALTH` (Lv 2), `PIVOTAR` (Lv 3), `ESCALONAR` (Lv 4), `MASCARAR` (Lv 5).
  2. **Firewall:** Aumenta ETA inimigo e desbloqueia `IDS` (Lv 2), `TARPIT` (Lv 3), `FOCO_TRACE` (Lv 4), `CAMADA_OCULTA` (Lv 5).
  3. **CAI Automático:** Aumenta a velocidade de Trace do CAI (`0.65 + caiLevel × 0.14`) e libera mais ações automáticas (`1 → 2 → 3`).
  4. **Núcleo:** Aumenta `RAM` máxima (`4 + sysLevel`), reduz o atraso de detecção contra `STEALTH` e libera Investigação Grátis no Lv 3.

---

## 5. PvP vs. PvE & Economia Brutal
- **PvP (Alto Risco, Alta Recompensa):**
  - Invadir com sucesso rouba **35% dos `CR` acumulados do alvo** (além da recompensa base) e causa perda pesada de `REP` (`75%` do ganho do atacante).
  - Segurar uma invasão no **Firewall** confisca `CR` do atacante derrotado (`25%` no Manual, `10%` no Automático) + penalidade de `REP`.
  - Jogadores ricos (`>= 150 CR`) ficam marcados como **`[ALVO VALIOSO]`** na lista — quem sabe atacar bem enriquece rápido, mas vira alvo prioritário.
  - Escudo temporário pós-derrota (`2 min` no playtest; atacar quebra o escudo).
- **Névoa de Reputação:** O `REP` de outros jogadores aparece oculto (`??? REP`) na `REDE` e no `RANKING` até que os dois jogadores interajam em PvP.
- **Logs do Firewall & Investigação Forense:** A aba `LOGS` registra os ataques recebidos e a taxa de bloqueio do **Auto-Firewall**. Ataques `STEALTH` não atendidos deixam a origem oculta; o defensor pode investigar por **`25 CR`** (ou **grátis** a partir de **`NÚCLEO Lv 3`**) para revelar o autor e liberar contra-ataque.
- **PvE (3 Nós Fixos):** Sempre disponível para recuperar `CR` após derrotas no PvP (~40% do `CR` de um PvP) e treinar sem risco de contra-ataque.
