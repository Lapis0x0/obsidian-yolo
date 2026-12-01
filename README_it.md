<h1 align="center">YOLO</h1>
<p align="center">
  Assistente AI Agent-native per Obsidian — chat, scrittura, knowledge base e orchestrazione, tutto in un unico posto.
</p>

<p align="center"><a href="https://github.com/Lapis0x0/obsidian-yolo/commits/main">
    <img src="https://img.shields.io/github/last-commit/Lapis0x0/obsidian-yolo/main?style=flat-square&color=6c5ce7" alt="Last Commit">
  </a>
  <a href="https://github.com/Lapis0x0/obsidian-yolo/stargazers">
    <img src="https://img.shields.io/github/stars/Lapis0x0/obsidian-yolo?style=flat-square&color=6c5ce7" alt="GitHub Stars">
  </a>
  <a href="https://github.com/Lapis0x0/obsidian-yolo/releases/latest">
    <img src="https://img.shields.io/github/v/release/Lapis0x0/obsidian-yolo?style=flat-square&color=00b894" alt="Latest Release">
  </a>
  <a href="https://github.com/Lapis0x0/obsidian-yolo/releases">
    <img src="https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FLapis0x0%2Fobsidian-yolo%2Fdownload-metrics%2Fbadge.json&style=flat-square" alt="Downloads">
  </a>
  <a href="https://github.com/Lapis0x0/obsidian-yolo/blob/main/LICENSE">
    <img src="https://img.shields.io/github/license/Lapis0x0/obsidian-yolo?style=flat-square&color=636e72" alt="License">
  </a>
</p>

<p align="center">
  <a href="./README.md">English</a> | <a href="./README_zh-CN.md">简体中文</a> | <b>Italiano</b> | <a href="./README_es.md">Español</a>
</p>

<p align="center">
  <a href="./documentation/it/README.md"><b>Documentazione</b></a> | <a href="./documentation/it/getting-started.md">Guida rapida</a> | <a href="./documentation/it/faq.md">Domande frequenti</a>
</p>

<p align="center">
  <a href="https://discord.gg/d8EHm48ppU">
    <img src="https://img.shields.io/badge/Discord-Unisciti_alla_community-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Unisciti alla community Discord">
  </a>
</p>

> [!NOTE]
> YOLO non è più presente nella directory ufficiale dei plugin della community di Obsidian. Lo sviluppo continua normalmente. I nuovi utenti possono installarlo tramite [BRAT o download manuale](#installazione-e-aggiornamenti); le installazioni esistenti continuano a funzionare. Vedi [Perché YOLO non è nella directory della community](#perché-yolo-non-è-nella-directory-della-community).

## Sponsors

<table>
<tr>
<td width="200" align="center" valign="middle">
  <a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO">
    <img src="./assets/sponsor-sidrune.png" alt="Sidrune AI" width="163">
  </a>
</td>
<td valign="middle">
  Grazie a <b><a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO">Sidrune AI</a></b> per aver sponsorizzato questo progetto! Sidrune AI è un servizio di inoltro API che aiuta sviluppatori indipendenti e aziende ad accedere e gestire i principali modelli di AI del mondo tramite un'unica API. La pianificazione dinamica su più linee migliora la disponibilità, e prestazioni dei modelli, tempi di risposta e costi sono trasparenti. Con Fable 5.1, Sidrune AI consente di risparmiare fino a circa il 90% rispetto ai prezzi dell'API ufficiale di Claude. Registrandoti tramite questo link ricevi 3 $ di credito API gratuito.
  <br><br>
  <a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO"><b>Registrati su Sidrune AI →</b></a>
</td>
</tr>
</table>

## Novità recenti

- **`1.6`**
  - **Modelli di embedding locali on-device e knowledge base multiple**: indicizza senza alcuna chiave API, suddividi e gestisci le knowledge base in modo indipendente, e lascia che l'Agent scelga automaticamente quella giusta in base al nome.
  - **Chat CLI**: su desktop puoi pilotare Claude Code, Codex, Hermes, Pi o Grok CLI già autenticati sul tuo dispositivo dalla stessa interfaccia di chat.
  - **La nuova Modalità di apprendimento**: trasforma qualsiasi argomento e materiale di riferimento in un progetto di studio personalizzato con scalette strutturate, concetti chiave, flashcard e una mappa interattiva delle conoscenze, supportata dalla ripetizione dilazionata FSRS e dall'importazione di pacchetti Anki `.apkg` per un ripasso sostenibile nel lungo periodo.

- **`1.5`**: Introduce un nuovo runtime Agent che trasforma l'AI da semplice Q&A in collaborazione attiva—con tool calling completo, MCP, Skills, Bash desktop, subagent e ricerca web—oltre a contesto e memoria per sessioni lunghe, RAG ibrido rinnovato, sincronizzazione del focus e consapevolezza PDF, e chat multi-finestra con Agent in background.

## Highlights

<table>
<tr>
<td width="50%" align="center"><b>Un'esperienza Agent completa | Usa Codex / Claude Code dentro Obsidian</b></td>
<td width="50%" align="center"><b>Trasforma la conoscenza del Vault in padronanza duratura</b></td>
</tr>
<tr valign="top">
<td align="center"><img src="./assets/agent.webp" alt="Agent" width="100%"></td>
<td align="center"><img src="./assets/learning-mode.gif" alt="Learning Mode" width="100%"></td>
</tr>
<tr valign="top">
<td align="center">Non si limita a rispondere. YOLO comprende e gestisce direttamente il tuo Vault, utilizza strumenti e server MCP e applica le Skills per completare il lavoro secondo il tuo metodo. Su desktop puoi passare con un clic a un agent CLI supportato già autenticato e lasciarlo lavorare direttamente nel tuo Vault.</td>
<td align="center">Trasforma argomenti e materiali in un sistema di apprendimento personale, poi usa flashcard e ripassi basati su FSRS per convertire gli appunti salvati in conoscenze durature.</td>
</tr>
<tr>
<td colspan="2" align="center"><b>YOLO Whiteboard | Un'implementazione ad alte prestazioni di Obsidian Canvas</b></td>
</tr>
<tr>
<td colspan="2" align="center"><img src="./assets/whiteboard.gif" alt="YOLO Whiteboard" width="100%"></td>
</tr>
<tr>
<td colspan="2" align="center">Per ora puoi considerarlo un Obsidian Canvas da diverse a decine di volte più veloce. Presto arriveranno altre funzioni che ampliano i confini tra IA e pensiero umano.</td>
</tr>
</table>

## Funzionalità

Oltre alle capacità principali sopra descritte, YOLO fornisce anche:

| Funzionalità | Descrizione |
|--------------|-------------|
| 🖥️ Agent CLI (desktop) | Riutilizza un agent CLI supportato già autenticato sul tuo dispositivo, tra cui Claude Code, Codex, Hermes, Pi e Grok, direttamente dentro Obsidian |
| 🔌 Supporto per Agent esterni | Collega client MCP come Hermes e OpenClaw alla ricerca nel Vault di YOLO oppure delega attività a un Agent YOLO configurato |
| ⚡ Quick Ask | Chiedi, modifica e continua a scrivere senza lasciare l'editor |
| 🔎 Vault RAG | Cerca nell'intero Vault per ottenere risposte fondate sui tuoi appunti |
| 🪟 Chat Multi-Finestra | Gestisci in parallelo attività e contesti diversi in finestre di chat indipendenti |
| 🧠 Sistema di memoria | Permette a YOLO di ricordare preferenze, abitudini e contesto a lungo termine per conversazioni più coerenti |
| 🪡 Cursor Chat | Aggiunta contesto con un click, conversazione a portata di mano |
| ⌨️ Completamento Tab | Completamento AI in tempo reale per una scrittura più fluida e naturale |
| 🎛️ Supporto Multi-Modello | OpenAI, Claude, Gemini, DeepSeek e altri modelli mainstream, liberamente commutabili |
| 🌍 i18n | Supporto nativo multi-lingua |

## Installazione e aggiornamenti

### Installa con BRAT (consigliato, desktop e mobile)

[BRAT](https://obsidian.md/plugins?id=obsidian42-brat) è un plugin presente nella directory ufficiale della community che installa plugin da GitHub e li tiene aggiornati.

1. Apri **Impostazioni → Plugin della community → Sfoglia**, cerca **BRAT**, poi installalo e abilitalo
2. Nelle impostazioni di BRAT, clicca **Add beta plugin** e inserisci `Lapis0x0/obsidian-yolo`
3. Abilita **YOLO** una volta installato. Da lì in poi BRAT controllerà gli aggiornamenti

### Installazione manuale

1. Scarica `main.js`, `manifest.json` e `styles.css` dall'[ultima release](https://github.com/Lapis0x0/obsidian-yolo/releases/latest)
2. Crea la cartella `<vault>/.obsidian/plugins/yolo/`
3. Metti i tre file nella cartella, poi ricarica e abilita **YOLO** in **Impostazioni → Plugin della community**

### Usi già YOLO?

- Il plugin, le impostazioni e i dati non cambiano.
- **Desktop**: l'aggiornamento integrato di YOLO continua ad aggiornare sia il plugin sia i moduli. Puoi cambiarlo in **Impostazioni → YOLO → Altro → Aggiornamenti**.
- **Mobile**: i moduli si aggiornano ancora dall'app, ma il plugin principale non si aggiorna da solo. Aggiungi `Lapis0x0/obsidian-yolo` tramite BRAT come descritto sopra.

### Primi passi

1. Configura una API key nelle impostazioni del plugin ([OpenAI](https://platform.openai.com/api-keys) / [Anthropic](https://console.anthropic.com/settings/keys) / [Gemini](https://aistudio.google.com/apikey) / [Groq](https://console.groq.com/keys)), oppure accedi con il tuo ChatGPT OAuth / Gemini OAuth
2. Apri la sidebar per iniziare a chattare, oppure digita `@` nell'editor per provare Quick Ask

> [!WARNING]
> YOLO non può funzionare insieme a [Smart Composer](https://github.com/glowingjade/obsidian-smart-composer). Disabilita o disinstalla Smart Composer prima di usare YOLO.

## Perché YOLO non è nella directory della community

In breve: YOLO scarica i suoi moduli e componenti runtime quando servono, e questo è in conflitto con le nuove regole di revisione di Obsidian. Abbiamo scelto di mantenere questo design.

<details>
<summary>Leggi la spiegazione completa</summary>

**Cosa è successo**

A fine novembre 2026, dopo aver introdotto nuovi controlli di revisione automatici, Obsidian ha rimosso YOLO dalla directory ufficiale dei plugin della community. **I motivi sono due: l'aggiornamento automatico integrato di YOLO su desktop e il download su richiesta di moduli e componenti runtime. Entrambi sono in conflitto con la regola di Obsidian che vieta ai plugin di installare o aggiornare se stessi o le proprie dipendenze.**

Una directory ufficiale serve tutti gli utenti di Obsidian, quindi ha bisogno che tutto il codice eseguito da un plugin venga revisionato al momento dell'invio, non scaricato dopo l'installazione. **Capiamo il compromesso dietro questa regola.**

**Perché YOLO separa moduli e componenti**

YOLO ha molte funzionalità, ma la maggior parte delle persone ne usa solo una parte. Non volevamo che diventasse un unico grande plugin da scaricare per intero, quindi l'abbiamo diviso in parti da aggiungere quando servono:

- Il **plugin principale** contiene le funzionalità che usano quasi tutti, come la chat e l'aiuto alla scrittura, e cerchiamo di mantenerlo leggero.
- I **moduli** sono funzionalità più grandi e indipendenti, come la Whiteboard. Se ti serve, lo installi dalle impostazioni. Se no, non occupa spazio, e puoi disabilitarlo o disinstallarlo quando vuoi.
- I **componenti runtime** sono le dipendenze pesanti dietro alcune funzionalità, come l'analisi dei PDF o il motore che esegue i modelli di embedding locali. Vengono scaricati solo la prima volta che usi quelle funzionalità. Il solo motore di embedding locale pesa circa 27 MB, e se non usi gli embedding locali non lo scarichi mai.

Cosa significa per te:

- Il plugin resta leggero, e spendi spazio e banda solo per ciò che usi.
- I moduli si aggiornano per conto loro. Una correzione alla Whiteboard non deve aspettare la prossima release del plugin.

**Cosa significherebbe adeguarsi**

Con le nuove regole, tutto il codice eseguito da un plugin deve stare nel `main.js` revisionato al momento dell'invio. Per YOLO restano due opzioni:

- **Mettere tutto in `main.js`**: `main.js` pesa già circa 5,8 MB. Reinserire tutti i moduli e i componenti runtime aggiungerebbe più di 9 MB di codice per ogni utente, più un file WASM di circa 27 MB per gli embedding locali, che tu usi o meno queste funzionalità. Ogni piccola correzione a un modulo o a un componente richiederebbe anche una nuova release dell'intero plugin.
- **Eliminare quelle funzionalità**: knowledge base locali, analisi dei PDF e Whiteboard sparirebbero, e YOLO ne uscirebbe fortemente limitato.

Non volevamo nessuna delle due, quindi YOLO mantiene il design attuale e lascia la directory ufficiale.

**Cosa puoi verificare da solo**

Fuori dalla directory ufficiale non c'è una revisione di Obsidian che garantisca per il plugin, quindi **usare YOLO significa fidarsi di questo repository**. Ecco cosa puoi controllare:

- **Fonti fisse**: moduli e componenti runtime vengono scaricati solo dal catalogo che manteniamo noi, mai da repository di terze parti qualsiasi.
- **Controlli di integrità**: ogni file scaricato deve superare un controllo SHA-256 prima di essere usato.
- **Open source**: il codice del plugin, dei moduli e dei componenti runtime è tutto in questo repository. Lo scanner di Obsidian ha confermato che il `main.js` pubblicato corrisponde al sorgente byte per byte.

</details>

## Roadmap

- [x] Ricerca Vault AI migliore e più forte
- [x] Agent in Background (automazione task lunghi)
- [x] Orchestrazione Multi-Agent (tramite subagent)
- [x] Modalità di apprendimento — una vista di studio dedicata
- [ ] Modalità di annotazione — annotazioni e suggerimenti AI in tempo reale sulle note
- [ ] Assistente integrato — helper fissato nell'angolo per config/agent, con compattazione automatica e task programmati
- [x] Lavagna AI migliore
- [ ] Input vocale e note riunione

## Documentazione

La documentazione completa si trova in **[documentation/it](./documentation/it/README.md)**: dalla prima configurazione alle funzionalità avanzate.

| | |
|---|---|
| [Primi passi](./documentation/it/getting-started.md) | Installazione, configurazione di un modello, prima conversazione |
| [Modelli e provider](./documentation/it/models.md) | Collegare i vari servizi, login OAuth, parametri dei modelli |
| [Chat](./documentation/it/chat.md) | Citare note, le tre modalità, approvazione degli strumenti |
| [Sparkle](./documentation/it/sparkle.md) | Quick Ask, completamento con Tab, riscrittura della selezione |
| [Knowledge base](./documentation/it/knowledge-base.md) | Indicizzazione, knowledge base multiple, embedding locali |
| [Strumenti e permessi](./documentation/it/tools-and-permissions.md) | Cosa può fare e come limitarlo |
| [Impostazioni](./documentation/it/settings-reference.md) · [FAQ](./documentation/it/faq.md) | Consultazione |

> Gli screenshot usano l'interfaccia in inglese e sono condivisi tra tutte le lingue.

## Feedback & Issue

Hai trovato un bug, qualcosa di confuso o hai un'idea? Apri un issue:

🐛 [Segnala un bug](https://github.com/Lapis0x0/obsidian-yolo/issues/new?template=bug_report.yml) · ✨ [Richiedi una funzionalità](https://github.com/Lapis0x0/obsidian-yolo/issues/new?template=feature_request.yml)

Cosa aiuta di più:

- Bug con una riproduzione chiara (versione di Obsidian, sistema operativo, versione del plugin, cosa hai fatto, cosa è successo)
- Segnalazioni "ho provato X e ho ottenuto Y" — attriti UX, formulazioni confuse, documentazione rotta, traduzioni obsolete
- Idee di funzionalità concrete legate a un caso d'uso reale ("quando faccio A, vorrei B perché C")

Per favore cerca tra gli issue esistenti prima per evitare duplicati. I template sono in inglese.

## Contribuire

Sono benvenuti tutti i tipi di contributo — segnalazioni bug, miglioramenti documentazione, miglioramenti funzionalità.

**Per funzionalità maggiori, apri prima una issue per discutere fattibilità e implementazione.**

Consulta [CONTRIBUTING.md](./CONTRIBUTING.md) per la guida completa: quali contributi sono benvenuti, la policy sulle PR assistite dall'AI, le linee guida sulle dimensioni e la configurazione dell'ambiente di sviluppo.

## Riconoscimenti

Grazie a [Smart Composer](https://github.com/glowingjade/obsidian-smart-composer) per il lavoro originale — senza di loro, YOLO non esisterebbe.

Ringraziamenti speciali a [Kilo Code](https://kilo.ai) per il loro sponsorship. Kilo è una piattaforma open-source di assistenti AI per la programmazione con 500+ modelli AI, che aiuta gli sviluppatori a costruire e iterare più velocemente.

<p align="center">
  <a href="https://kilo.ai" target="_blank">
    <img src="https://img.shields.io/badge/Sponsored_by-Kilo_Code-FF6B6B?style=for-the-badge" alt="Sponsored by Kilo Code" height="30">
  </a>
</p>

## Supporto

Se trovi YOLO utile, considera di supportare il progetto:

<p align="center">
  <a href="https://buymeacoffee.com/lapis0x0" target="_blank">
    <img src="https://img.shields.io/badge/Buy Me a Coffee-Support Developer-FFDD00?style=for-the-badge" alt="Buy Me a Coffee">
  </a>
  &nbsp;
  <a href="https://afdian.com/a/lapis0x0" target="_blank">
    <img src="https://img.shields.io/badge/爱发电-Support Developer-fd6c9e?style=for-the-badge" alt="爱发电">
  </a>
  &nbsp;
  <a href="https://github.com/Lapis0x0/obsidian-yolo/blob/main/donation-qr.jpg" target="_blank">
    <img src="https://img.shields.io/badge/WeChat/Alipay-Donation QR-00D924?style=for-the-badge" alt="WeChat/Alipay Donation QR">
  </a>
</p>

I log di sviluppo sono regolarmente aggiornati sul [blog](https://www.lapis.cafe).

## Licenza

[MIT License](LICENSE)

## Star History

[![Star History Chart](https://star-history.dera.page/svg?repos=Lapis0x0/obsidian-yolo&type=Date)](https://star-history.dera.page/#Lapis0x0/obsidian-yolo&type=date)
