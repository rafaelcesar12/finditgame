# 🔮 FIND IT! — Setup & Deploy

Jogo multiplayer online baseado no Dobble. Use qualquer dispositivo, jogue com até 6 pessoas em tempo real.

---

## 1. Criar conta no Supabase (gratuito)

1. Acesse **https://supabase.com** e crie uma conta gratuita
2. Clique em **"New project"**
3. Dê um nome (ex: `findit-game`), escolha uma senha e região (South America - São Paulo)
4. Aguarde o projeto ser criado (~1 minuto)

---

## 2. Ativar Realtime no Supabase

O jogo usa **Supabase Realtime Broadcast** — não precisa criar tabelas, só ativar:

1. No painel do projeto, vá em **Settings → API**
2. Copie:
   - **Project URL** → algo como `https://xyzxyz.supabase.co`
   - **anon / public key** → chave longa começando com `eyJ...`

---

## 3. Configurar as credenciais no jogo

Abra o arquivo **`game.js`** e substitua as linhas no topo:

```js
const SUPABASE_URL  = 'https://SEU_PROJETO.supabase.co';
const SUPABASE_ANON = 'SUA_CHAVE_ANON_AQUI';
```

**Ou** (recomendado para Netlify): use variáveis de ambiente.

### Via Netlify Environment Variables:

1. No painel da Netlify, vá em **Site configuration → Environment variables**
2. Adicione:
   - `SUPABASE_URL` = `https://SEU_PROJETO.supabase.co`
   - `SUPABASE_ANON` = `sua_chave_anon`

Depois adicione este script no `index.html` **antes** do `<script src="game.js">`:

```html
<script>
  // Gerado pelo Netlify durante o build
  window.SUPABASE_URL  = '%%SUPABASE_URL%%';
  window.SUPABASE_ANON = '%%SUPABASE_ANON%%';
</script>
```

E no `netlify.toml`, adicione:

```toml
[build]
  command = "node inject-env.js"
  publish = "."
```

Ou simplesmente edite o `game.js` diretamente com as credenciais — a chave `anon` é pública por design (não é segredo).

---

## 4. Deploy no Netlify

### Opção A — Drag & Drop (mais fácil):

1. Acesse **https://app.netlify.com**
2. Arraste a **pasta `findit/`** inteira para a área de deploy
3. Pronto! O jogo estará online em segundos.

### Opção B — Via GitHub:

1. Suba os arquivos para um repositório GitHub
2. No Netlify: **"Add new site" → "Import an existing project"**
3. Conecte ao GitHub e selecione o repositório
4. Build settings:
   - **Publish directory:** `.` (ponto)
   - **Build command:** (deixar vazio)
5. Clique em **Deploy**

---

## 5. Configurar Supabase Realtime Policies

Por padrão o Realtime Broadcast não precisa de auth — mas para garantir que funcione:

1. No Supabase, vá em **Realtime → Channels**
2. Certifique que está habilitado
3. Em **Authentication → Policies**, o acesso anônimo deve estar permitido (padrão)

---

## Estrutura do projeto

```
findit/
├── index.html      ← HTML principal
├── style.css       ← Estilos completos
├── game.js         ← Lógica do jogo + Supabase
├── netlify.toml    ← Config do Netlify
└── README.md       ← Este arquivo
```

---

## Como jogar

1. Jogador 1 clica **"Criar Sala"** e compartilha o código de 4 letras
2. Demais jogadores entram com o código
3. O host clica **"Iniciar Jogo"** (mínimo 2 jogadores, máximo 6)
4. A **carta central** fica no meio — cada jogador vê a **sua carta**
5. Clique no símbolo que aparece em **ambas as cartas** ao mesmo tempo
6. Quem clicar primeiro ganha 1 ponto e a carta nova vira o centro
7. O jogo termina quando o baralho acabar — 57 cartas no total

---

## Tecnologias

- **Baralho**: Plano projetivo de ordem 7 (matemática pura) — 57 cartas, 8 símbolos cada, exatamente 1 símbolo em comum entre quaisquer duas cartas
- **Multiplayer**: Supabase Realtime Broadcast (WebSockets sem servidor)
- **Deploy**: Netlify (HTML/CSS/JS estático — zero custo)
- **Fontes**: Cinzel Decorative + Nunito (Google Fonts)
