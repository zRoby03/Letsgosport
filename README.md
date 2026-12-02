# LetsGoSport

LetsGoSport è un'applicazione web per la gestione di un'associazione sportiva. Riunisce in un solo sito la pubblicazione di corsi e gare, la registrazione degli utenti, le iscrizioni, il profilo personale e la comunicazione in tempo reale.

L'obiettivo è offrire un punto unico per consultare le attività e gestire utenti, partecipazioni e comunicazioni.

Funzioni principali:

- catalogo pubblico di corsi, gare e coach;
- registrazione, login, logout e profilo personale;
- iscrizione e disiscrizione da corsi e gare;
- chat generale, chat di corsi e gare e chat private;
- allegati e messaggi vocali;
- chiamate audio/video e condivisione dello schermo;
- gestione di utenti, corsi e gare;
- interfaccia responsive e supporto PWA parziale.

I ruoli applicativi sono:

- **PARTNER**: consulta le attività, gestisce il profilo, si iscrive e usa le chat autorizzate;
- **COACH**: dispone anche dell'area coach, visualizza i propri corsi e gli iscritti e modera le chat consentite;
- **ADMIN**: gestisce utenti, ruoli, corsi, gare e contenuti delle chat.

## Tecnologie utilizzate

| Tecnologia | Utilizzo nel progetto |
| --- | --- |
| HTML5, CSS3 e JavaScript | Interfaccia, responsive design e logica eseguita nel browser |
| Node.js ed Express 5 | Server HTTP, API e middleware |
| MySQL e `mysql2` | Persistenza di utenti, corsi, gare, iscrizioni, messaggi e sessioni |
| Socket.IO | Chat, presenza, digitazione e segnalazione delle chiamate |
| WebRTC e MediaRecorder | Audio, video, condivisione schermo e messaggi vocali |
| Multer | Caricamento controllato di immagini, PDF e audio |
| bcrypt | Hash e verifica delle password |
| `express-session` e `express-mysql-session` | Sessioni autenticate conservate in MySQL |
| Axios | Verifica server-side di Google reCAPTCHA |
| Manifest e service worker | Installazione PWA e cache degli asset statici |
| dotenv | Caricamento della configurazione da `.env` |
| Render | Predisposizione per la distribuzione online tramite `PORT`, proxy HTTPS e variabili d'ambiente |

Il progetto **non usa PHP**: il backend è interamente implementato con Node.js ed Express.

## Struttura del progetto

```text
Letsgosport/
├── server.js                       # avvio HTTP, Socket.IO e WebRTC signaling
├── routes/                         # API di autenticazione, utenti, coach e admin
├── config/                         # connessione MySQL e configurazione upload
├── utils/                          # validazione e controlli di sicurezza
├── database/
│   ├── consegna_universitaria.sql  # creazione completa del database
│   └── migrations/                 # migrazioni incrementali
└── public/
    ├── index.html                  # interfaccia principale
    ├── js/                         # moduli JavaScript del browser
    ├── css/                        # stili generali e delle aree applicative
    ├── uploads/                    # asset statici inclusi nel repository
    ├── manifest.json               # configurazione PWA
    └── sw.js                       # service worker
```

File e cartelle principali:

- `server.js` configura Express, sessioni, file statici, API, Socket.IO, chat e segnalazione WebRTC;
- `routes/` contiene le route pubbliche, di autenticazione, utente, coach e amministratore;
- `config/db.js` crea il pool MySQL e verifica la connessione prima dell'avvio;
- `config/upload.js` configura Multer e controlla dimensione, MIME, estensione e firma dei file;
- `utils/` contiene validazione, percorsi sicuri, token degli allegati e controlli Socket.IO;
- `database/consegna_universitaria.sql` crea lo schema completo;
- `public/js/` contiene la logica dell'interfaccia, della chat e delle chiamate;
- `public/css/` contiene gli stili responsive;
- `public/uploads/` contiene gli asset inclusi nel repository. Gli upload dinamici sono gestiti separatamente.

## Requisiti per l'avvio locale

- **Node.js 20 o successivo**. La CI usa Node.js 24.
- **npm**, normalmente installato insieme a Node.js.
- **MySQL Server** raggiungibile dal computer.
- **Git**, necessario se il repository viene clonato.
- **MySQL Workbench** o un altro client MySQL per importare lo script SQL.

Non sono richiesti PHP, Apache o XAMPP.

## Installazione locale

### 1. Scaricare il progetto

Clonazione con Git:

```powershell
git clone https://github.com/zRoby03/Letsgosport.git
cd Letsgosport
```

In alternativa, estrarre l'archivio del progetto e aprire PowerShell nella cartella che contiene `package.json`.

### 2. Installare le dipendenze

Poiché il repository contiene `package-lock.json`, il comando consigliato è:

```powershell
npm ci
```

In alternativa è possibile usare `npm install`.

### 3. Creare il database

Avviare MySQL e importare:

```text
database/consegna_universitaria.sql
```

Lo script crea il database `letsgosport`, tutte le tabelle necessarie e un account amministratore dimostrativo. Non inserisce corsi o gare dimostrativi. **Attenzione:** contiene istruzioni `DROP TABLE`; deve quindi essere importato soltanto in un ambiente locale o in un database che può essere ricreato.

Con MySQL Workbench è possibile aprire il file ed eseguirlo. Da PowerShell, se il client `mysql` è disponibile nel `PATH`:

```powershell
Get-Content .\database\consegna_universitaria.sql -Raw | mysql -u root -p
```

#### Account amministratore locale

Dopo l'importazione dello script è disponibile questo account per la valutazione:

| Ruolo | Email | Password |
| --- | --- | --- |
| `ADMIN` | `adminlocale@test.it` | `11111111` |

La password non viene salvata in chiaro nel database: lo script contiene il relativo hash bcrypt. L'account è destinato esclusivamente alle prove locali e alla consegna universitaria. Non usare queste credenziali in produzione e non importare lo script senza modifiche in un database pubblico.

### 4. Creare il file `.env`

```powershell
Copy-Item .env.example .env
notepad .env
```

Compilare almeno `DB_HOST`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` e `SESSION_SECRET`.

### 5. Avviare il server

```powershell
npm start
```

Con la configurazione predefinita il terminale deve mostrare:

```text
Connessione al database verificata.
Server attivo sulla porta 3000
```

Aprire quindi [http://localhost:3000](http://localhost:3000).

Il sito deve essere aperto tramite il server Node.js. **Non aprire direttamente `public/index.html`**, perché le API, le sessioni e Socket.IO non sarebbero disponibili.

## Avvio del progetto

I comandi definiti e compatibili con `package.json` sono:

```powershell
npm ci
npm start
```

`npm start` esegue `node server.js`. È disponibile anche `npm run dev`, che al momento esegue lo stesso comando.

Indirizzi utili:

- applicazione: [http://localhost:3000](http://localhost:3000);
- health check: [http://localhost:3000/api/health](http://localhost:3000/api/health).

Una risposta corretta del health check contiene `status: "ok"`, `database: "connected"` e `release: "local"`.

## Versione online

### Visitare il sito già pubblicato

La versione pubblica è disponibile su Render:

- **applicazione:** [https://letsgosport.onrender.com](https://letsgosport.onrender.com);
- **controllo server e database:** [https://letsgosport.onrender.com/api/health](https://letsgosport.onrender.com/api/health).

Per visitarla non servono Node.js, MySQL o l'installazione del repository: è sufficiente aprire il primo collegamento in un browser moderno con JavaScript e cookie abilitati. La registrazione pubblica crea un account `PARTNER`; le aree `COACH` e `ADMIN` richiedono account con quei ruoli già presenti nel database online. Per chiamate, videochiamate, messaggi vocali e condivisione dello schermo il browser chiederà anche i relativi permessi.

Il primo caricamento può richiedere più tempo se il servizio Render è inattivo e deve riavviarsi. In tal caso attendere qualche secondo, ricaricare la pagina e controllare l'endpoint `/api/health`.

### Come funziona il collegamento online

1. Il browser apre il dominio Render tramite HTTPS e riceve `index.html`, CSS, JavaScript e immagini dal server Express.
2. Il frontend usa richieste `fetch` verso le API `/api/...` dello stesso dominio. Express valida i dati e la sessione, interroga il database MySQL remoto e restituisce JSON.
3. Il cookie di sessione è `httpOnly`, `sameSite=lax` e, in produzione, `secure`; la sessione viene conservata in MySQL e non nel browser.
4. Socket.IO mantiene il canale in tempo reale per chat, presenza, digitazione e segnalazione delle chiamate.
5. Dopo la segnalazione, audio, video e schermo viaggiano tramite WebRTC. Il browser prova una connessione diretta e, se disponibile, può usare un relay TURN quando la rete blocca il collegamento diretto.

Per usare Cloudflare Realtime TURN, crea una chiave TURN nella sezione Realtime di Cloudflare e configura in Render:

- `TURN_KEY_ID`: il TURN Token ID.
- `TURN_KEY_API_TOKEN`: l'API Token della chiave TURN, distinto dalle credenziali R2. Rimane sul server; il browser riceve credenziali temporanee tramite l'API autenticata `/api/chiamate/ice`.
- `TURN_ALLOWED_EMAILS`: per lo staging, gli indirizzi degli account di prova separati da virgole. Se vuota, il relay è disponibile a tutti gli utenti autenticati.
- `TURN_ENABLED=false`: blocca l'emissione di nuove credenziali; quelle già emesse restano valide fino alla scadenza o alla revoca su Cloudflare.
- `TURN_TTL_SECONDS`: durata delle credenziali, predefinita 14.400 secondi (4 ore), tra 60 e 172.800. La durata deve coprire la chiamata; al momento non viene effettuato il rinnovo durante una chiamata.

Il browser mantiene `iceTransportPolicy: all`, consentendo ICE di preferire un percorso diretto quando disponibile. Il profilo di risparmio limita la webcam a 640×480 e 15 fps, richiede audio mono e prova a limitare l'invio a 500 kbit/s per il video e 32 kbit/s per l'audio. La condivisione schermo usa al massimo 1280×720 e 15 fps con lo stesso limite di bitrate. I limiti RTP dipendono dal supporto del browser e non comprendono tutto l'overhead di rete.

Il relay Cloudflare ha una quota operativa predefinita di **100 GB decimali per mese solare UTC**. A 80 GB compare un avviso amministrativo; a 90 GB il server smette di emettere nuove credenziali; a 100 GB revoca quelle ancora valide registrate dall’applicazione e avvisa i client interessati. Un client chiude la chiamata solo se la coppia ICE selezionata sta usando TURN; i collegamenti diretti rimangono disponibili.

Il controllo legge `egressBytes` dalle statistiche Cloudflare, senza sommare l’ingresso né fidarsi dei contatori del browser. Dati e credenziali revocabili vengono conservati su TiDB/MySQL; non vengono salvati password TURN o token del provider. Una riduzione successiva delle statistiche non abbassa il contatore nello stesso mese. Al nuovo mese serve un controllo riuscito prima di riabilitare il relay. Statistiche, configurazione o database non verificabili bloccano le nuove autorizzazioni, lasciando possibile il collegamento diretto. Le revoche fallite restano da ritentare e sono visibili nell’area Admin.

Configurazione della quota:

- `TURN_TRAFFIC_BUDGET_ENABLED=true`: predefinito. Il valore esplicito `false` disabilita il controllo, segnalato nell’area Admin; non è un’impostazione consigliata per la produzione.
- `TURN_TRAFFIC_LIMIT_BYTES=100000000000`: limite mensile; le soglie di avviso e blocco sono l’80% e il 90%.
- `TURN_TRAFFIC_POLL_SECONDS=60`: intervallo dei controlli in background, configurabile tra 15 e 60 secondi.
- `CLOUDFLARE_ACCOUNT_ID`: ID dell’account che contiene le chiavi TURN.
- `CLOUDFLARE_ANALYTICS_API_TOKEN`: token separato con permesso **Account Analytics Read** per quell’account; inserirlo direttamente nelle variabili riservate di Render.
- `TURN_TRAFFIC_KEY_IDS`: elenco delle chiavi TURN di LetsGoSport, separate da virgole. **Staging e produzione devono avere lo stesso elenco e lo stesso limite.** Ogni servizio mantiene il proprio `TURN_KEY_ID` e il proprio `TURN_KEY_API_TOKEN` per emettere e revocare le credenziali locali. Se l’elenco manca, viene monitorata solo la chiave del servizio: questo non somma automaticamente due ambienti con chiavi distinte.

Non è necessario un altro database: ogni ambiente conserva il registro nel proprio DB esistente e legge il totale combinato delle chiavi da Cloudflare. Applicare `database/migrations/005_turn_traffic_budget.sql` ai database interessati; in alternativa il codice crea le tabelle mancanti se l’utente dispone di CREATE. L’endpoint `GET /api/admin/chiamate/traffico` è riservato agli amministratori ancora autorizzati nel database. Il pannello si aggiorna quando è aperta l’area Admin; il monitor del server funziona anche senza amministratori collegati.

**Prima attivazione:** completare le variabili prima di distribuire questa versione. Senza configurazione valida, le nuove credenziali Cloudflare vengono negate per impostazione predefinita. Le credenziali emesse dalle versioni precedenti non sono nel nuovo registro: revocare la vecchia chiave Cloudflare e usare una chiave nuova all’attivazione, aggiornando l’elenco condiviso e le variabili su entrambi gli ambienti. Una chiave precedente ancora attiva non è coperta dalle revoche per utente di questo registro. Questo controllo riguarda Cloudflare TURN; il percorso coturn richiede un controllo dedicato nel suo provider.

La quota **non è un tetto di fatturazione istantaneo**: statistiche campionate e ritardate, chiamate già autorizzate, indisponibilità del monitor e propagazione delle revoche possono causare superamenti. Il processo del server deve restare attivo: durante una sospensione o un arresto non può eseguire controlli o revoche; per un utilizzo continuativo va previsto un monitor sempre in esecuzione. Le chiamate già autorizzate a 90 GB possono continuare fino a revoca o scadenza: bloccare nuove emissioni non revoca da solo quelle credenziali. Le statistiche devono coprire tutte le chiavi interessate; altri progetti e SFU nell’account possono consumare parte della franchigia Cloudflare. Gli avvisi di budget del provider non bloccano i consumi.

Per il collaudo non caricare dati reali fino a 100 GB e non usare una soglia minuscola su una chiave di produzione: i test simulano valori di 80/90/100 byte e verificano il registro su un MySQL temporaneo quando `LGS_TEST_MYSQL_PORT` è configurata. Un eventuale test reale di revoca va eseguito con chiave e database di staging dedicati.

In alternativa, per un relay coturn configura:

- TURN_URLS contiene gli indirizzi pubblici del relay, separati da virgole. Includi un indirizzo TURN su UDP e, per le reti restrittive, TURN su TCP/TLS sulla porta 443.
- TURN_SHARED_SECRET contiene lo stesso segreto configurato sul relay con l'autenticazione REST di coturn (use-auth-secret e static-auth-secret). Il sito usa il segreto sul server per generare credenziali temporanee per gli utenti autenticati.

Dopo il deploy, prova una chiamata con un PC su Wi-Fi e un telefono su rete mobile per verificare ricezione di audio e video e aggiornamento degli indicatori su entrambi i lati.

### Archiviazione degli upload

Il bucket S3/R2 utilizzato dal servizio ha un tetto predefinito di 8 GB decimali. Puoi modificarlo con `MEDIA_STORAGE_LIMIT_BYTES=8000000000`; una variabile assente o vuota mantiene il limite di 8 GB, mentre un valore non valido blocca i caricamenti. Prima di ogni scrittura il server legge le dimensioni effettive degli oggetti nel bucket, comprese le pagine successive, e prenota nel database lo spazio dei caricamenti in corso. Le prenotazioni vengono sincronizzate con una transazione per evitare che upload simultanei superino il tetto. Quando lo spazio non basta, l'API risponde con HTTP 409 e conserva i file già presenti; se il controllo dello spazio non riesce, il caricamento viene rifiutato.

La tabella tecnica `media_upload_reservations` viene creata automaticamente al primo upload S3/R2 (il DB user deve avere il permesso CREATE); in alternativa è disponibile la migrazione idempotente `004_media_storage_quota.sql`. Una prenotazione con esito di rete incerto viene mantenuta anche dopo un riavvio: R2 potrebbe ancora completare quella scrittura. Le prenotazioni relative a oggetti visibili in R2 non vengono conteggiate due volte. Quelle di scritture definitivamente rifiutate con HTTP 4xx, escluso 408, vengono liberate. Le altre possono richiedere riconciliazione manuale dopo aver escluso scritture ancora in corso.

Ogni bucket deve essere associato a un solo database di controllo; le istanze che scrivono nello stesso bucket devono usare lo stesso database. La quota protegge le scritture effettuate da questo codice, inclusa la migrazione dei file. Non blocca caricamenti effettuati direttamente da Cloudflare o da applicazioni esterne e non impone un limite alle operazioni fatturabili. I 10 GB-mese gratuiti di R2 Standard sono condivisi tra i bucket dell'account: se si aggiungono altri bucket, bisogna ripartire il budget totale, per esempio 1 GB per staging e 7 GB per produzione.

In locale gli upload vengono salvati in `.data/uploads`. Su Render imposta un bucket S3 compatibile privato con `MEDIA_S3_BUCKET`, `AWS_REGION` e le credenziali AWS come segreti. Per un servizio compatibile come R2 imposta anche `MEDIA_S3_ENDPOINT`. In alternativa, imposta `MEDIA_DIR` su un disco effettivamente persistente. In produzione i nuovi upload rispondono 503 finché non è configurata una destinazione.

Gli allegati sono disponibili su `/api/chat/allegati/:id` solo per chi ha accesso alla stanza. Le foto usate da profili e catalogo continuano a essere servite sul loro URL.

`MESSAGE_RETENTION_DAYS` imposta la conservazione dei messaggi. Il valore predefinito è 15 giorni. La pulizia rimuove gli allegati solo dopo aver eliminato i messaggi scaduti e verificato che il file non abbia altri riferimenti.

Prima di ridistribuire, salva una copia del database e degli upload recuperabili dall'istanza attuale. Con le variabili dello staging e il percorso della copia dei file:

```powershell
npm run migrate:media -- --source=C:/backup/upload
npm run migrate:media -- --source=C:/backup/upload --apply
```

Il primo comando produce l'inventario. Il secondo copia senza sovrascrivere e lascia la sorgente disponibile. Il report elenca i file mancanti o non validi e restituisce codice 2 se richiedono verifica. Ripeti l'inventario dopo la copia, poi verifica un allegato autorizzato e uno negato dopo il riavvio.

I test di integrazione si eseguono con `npm test` e `LGS_TEST_MYSQL_PORT` impostata sulla porta di un MySQL di test locale. Il test crea un database temporaneo e lo rimuove al termine.

### Staging e migrazioni

Il Blueprint `render.staging.yaml` descrive un servizio di staging separato, con `npm ci`, deploy manuale e controllo HTTP su `/api/health`. Seleziona il file e il branch da collaudare durante la configurazione. Usa un database e un bucket dedicati allo staging, con dati e account di prova.

Prima di esporre lo staging, sostituisci l'account amministratore dimostrativo dello schema con un account di prova dedicato.

Su un database già esistente, applica `002_message_delivery.sql` e `003_private_conversations.sql` in quest'ordine prima del deploy, dopo aver provato la migrazione e il ripristino su una copia. La prima migrazione si applica una volta. La seconda ricostruisce le conversazioni dai messaggi già salvati. Per i database nuovi, lo schema completo include già entrambe le strutture.

La versione locale e quella online sono due esecuzioni separate: usano indirizzi e database differenti. Un account creato in locale non compare automaticamente online e viceversa. Di conseguenza, l'account `adminlocale@test.it` è garantito soltanto dopo l'importazione locale di `database/consegna_universitaria.sql` e non deve essere considerato disponibile sul sito Render.


## Sicurezza, chiamate e cancellazione account

Solo gli admin avviano chiamate; coach e partner possono riceverle. Il controllo è applicato anche dal server. Coach e partner trovano **Elimina account** nella propria area: password e conferma ELIMINA sono obbligatorie. La cancellazione rimuove i dati applicativi e mette in coda la rimozione fisica dei file, ritentata in caso di guasto dello storage.

Prima di distribuire applicare `database/migrations/006_account_privacy.sql` e configurare la chiave pubblica `RECAPTCHA_SITE_KEY` insieme alla segreta già prevista. Il sito non carica più Google alla visita: l’utente decide nel pannello cookie e il caricamento avviene solo nei moduli di autenticazione. Completare l’informativa del titolare prima dell’uso con dati reali.

Dettagli e limiti in [SECURITY.md](SECURITY.md); risultati e prove riproducibili in [SECURITY_TESTS.md](SECURITY_TESTS.md). Nessun controllo locale equivale a una verifica del deploy di produzione.
