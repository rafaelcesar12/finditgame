# 🔮 FIND IT! — 3D

Jogo multiplayer online de achar o símbolo igual (estilo Dobble), agora em **3D** no navegador.
Jogue com 2 a 6 pessoas em qualquer dispositivo — computador ou celular.

Desenvolvido por **RafK**.

---

## Como jogar

1. Um jogador clica em **Criar Sala** e compartilha o código de 4 letras (ou o **link de convite**).
2. Os outros entram com o código, pela lista de salas abertas ou pelo link.
3. O host escolhe o modo e clica em **Iniciar Jogo**.

| Modo | Regra |
|---|---|
| 🃏 **Normal** | Ache o símbolo que a **sua carta** tem em comum com a **carta central**. Quem clicar primeiro ganha 1 ponto e a carta central vira a sua. Acaba quando o baralho de 57 cartas termina. |
| 🌀 **Madness** | Uma carta gigante com os 57 símbolos. Todo mundo procura o símbolo mostrado no topo; quem achar primeiro pontua e o símbolo some. |
| ⏱️ **Tempo** | Igual ao Normal, mas com 3 minutos. Quem tiver mais pontos vence. |

Errou o símbolo? Fica 1 segundo sem poder clicar (0,8 s no Madness) — igual a antes.

---

## Onde a partida roda (igual ao FUT4F)

A partida roda **no navegador de quem criou a sala** (o host). É ele quem embaralha, confere quem clicou primeiro e conta os pontos. Os outros jogadores se conectam **direto no host** por WebRTC (P2P).

Para os navegadores se "acharem", o jogo usa um *apresentador* (sinalização), que não roda a partida nem guarda nada:

- **Padrão (sem configurar nada):** brokers MQTT públicos e gratuitos (EMQX e HiveMQ, os dois ao mesmo tempo, um cobre o outro).
- **Opcional, mais estável:** o seu próprio Supabase. Crie um projeto grátis em https://supabase.com, copie a **Project URL** e a chave **anon/public** (Settings → API) e cole em `config.js`:

```js
window.FINDIT_CONFIG = {
  supabaseUrl: 'https://SEU_PROJETO.supabase.co',
  supabaseAnonKey: 'SUA_CHAVE_ANON',
};
```

Se a rede de alguém bloquear a conexão direta, as mensagens daquele jogador passam pelo apresentador automaticamente (o placar mostra "Conexão via servidor"). Importante:

- O host precisa **manter a aba aberta** — se ele sair, a sala acaba para todos.
- Como em qualquer jogo P2P, quem hospeda e os jogadores podem ver o IP uns dos outros.
- Os brokers públicos são abertos: não mande nada sigiloso no chat.

---

## Deploy

É um site estático, sem build:

- **Netlify:** arraste a pasta ou conecte o repositório (Publish directory: `.`, Build command: vazio).
- **Vercel:** importe o repositório, sem framework.

Para testar no seu computador, sirva a pasta por HTTP (abrir o `index.html` direto do disco não funciona por causa dos módulos JavaScript):

```powershell
python -m http.server 5173
```

e abra http://localhost:5173.

---

## Estrutura

```
index.html          telas e interface
style.css           visual (roxo e dourado do globo de cristal)
game.js             regras do jogo (iguais às de antes) + telas
config.js           Supabase opcional
js/scene3d.js       mesa e cartas 3D (Three.js)
js/net.js           partida no navegador do host (WebRTC P2P + plano B)
js/bus.js           apresentador: brokers MQTT públicos ou Supabase
js/symbols.js       atlas dos 57 símbolos (uma textura só)
js/symbols-data.js  desenhos dos símbolos (Twemoji)
js/sfx.js           efeitos sonoros gerados na hora (sem arquivos)
assets/             logo, ícone e arte do verso das cartas
```

## O que ficou mais leve

- Logo de 2 MB → 84 KB (WebP); `logo.png` de 2 MB → 220 KB.
- Os 57 símbolos vêm num arquivo só e viram **uma única textura** 3D.
- A biblioteca do Supabase só é baixada se você configurar o Supabase.
- A abertura não espera mais 1,8 s fixos: entra assim que o 3D está pronto.
- Celulares mais fracos ganham sombras desligadas e resolução limitada automaticamente.

## Créditos e licenças (tudo gratuito)

- Símbolos: [Twemoji](https://github.com/jdecked/twemoji) — © Twitter/X e colaboradores, **CC-BY 4.0**.
- 3D: [three.js](https://threejs.org) — licença MIT.
- Fontes: Cinzel Decorative e Nunito (Google Fonts, SIL Open Font License).
- Logo e arte do verso das cartas: RafK.
- Baralho: plano projetivo de ordem 7 — 57 cartas, 8 símbolos cada, sempre exatamente 1 símbolo em comum entre duas cartas.
