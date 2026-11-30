# Erdő Osztag

Körökre osztott, izometrikus 2 fős taktikai játék (*Laser Squad* ihletésű AP-rendszerrel, iránypáncéllal, látókúppal, háború ködével és reakciótűzzel), egyedi kézzel rajzolt erdei állatkarakterekkel és saját hangokkal.

## Futtatás helyben

Függőségek nélküli ES modulokra épül (Node.js 18+ szükséges a helyi statikus szerverhez és a tesztekhez):

```bash
node server.mjs
```

Ezután nyisd meg böngészőben a `http://127.0.0.1:3000` címet.

### Tesztek futtatása

```bash
node --test tests/engine.test.mjs
```

## Online hosting (GitHub Pages)

Mivel a projekt tiszta statikus HTML/CSS/ES modulokból áll build lépés nélkül, a GitHub repó **Settings → Pages** menüpontjában a `main` ág gyökerét (`/`) kiválasztva azonnal játszható egy publikus webcímen is.

## Firebase Realtime Database szabályok (Rules)

Az online 2 fős szobakezelés (`src/net/onlineRoom.js`) a `/rooms/<szobakód>` útvonalat használja a Firebase Realtime Database-ben (`erdo-jatek`). A teszteléshez / baráti játékhoz ajánlott biztonságosabb szabályok:

```json
{
  "rules": {
    "rooms": {
      "$roomCode": {
        ".read": true,
        ".write": true,
        ".validate": "newData.hasChildren(['code', 'status'])"
      }
    }
  }
}
```
