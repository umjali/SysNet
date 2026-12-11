# SysNet — Playtest MVP (5 Jogadores)

Protótipo jogável mobile-first (PWA) do **SysNet**: jogo assíncrono→sincronizado de invasão tática com **ETA dinâmico**, **Firewall ao vivo**, **PvP + PvE** e **Tier automático** pela soma dos upgrades.

## Rodar localmente

```bash
npm install
npm start
```

- `http://localhost:3000` (no PC)
- `http://<SEU_IP_LAN>:3000` (celulares no mesmo Wi-Fi)

Sem variáveis do Supabase, o servidor salva automaticamente em `data/state.json`.

---

## Hospedar Grátis 24/7 (Supabase + Render)

1. **Criar banco grátis no Supabase:**
   - Crie um projeto gratuito no [Supabase](https://supabase.com).
   - Abra **SQL Editor** → cole e rode o conteúdo de [`supabase_schema.sql`](./supabase_schema.sql).
   - Vá em **Project Settings → API Keys** e copie:
     - `Project URL` (`SUPABASE_URL`)
     - Uma **Secret key** (`sb_secret_...` → `SUPABASE_SECRET_KEY`). *(Não use `sb_publishable_...` no servidor; a chave legada `service_role` também funciona, mas a `sb_secret_...` é a recomendada.)*

2. **Subir o código para o GitHub:**
   - Crie um repositório no GitHub e faça push desta pasta (`d:\SysNet`).

3. **Publicar no Render (Free):**
   - No [Render](https://render.com), clique em **New → Blueprint** (ou **Web Service**) e conecte seu repositório.
   - O [`render.yaml`](./render.yaml) já configura build, start e `/health`.
   - Adicione as 2 variáveis de ambiente copiadas do Supabase:
     - `SUPABASE_URL`
     - `SUPABASE_SECRET_KEY`
   - Após o deploy, acesse `https://seu-app.onrender.com/health` para confirmar `"storage": "supabase"`.

## Testes

```bash
npm test
```

## Documentação
- Regras completas e direção visual: [GDD.md](./GDD.md)
