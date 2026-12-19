# Build independente da landing page

A landing institucional e o aplicativo usam entrypoints e diretórios de saída diferentes.

## Aplicativo

O comando consumido pelo Docker permanece inalterado:

```powershell
$env:VITE_API_URL='/api'
npm run build
```

Saída: `dist/`. A rota inicial pública apresenta o login do aplicativo.

## Landing — pré-lançamento

O modo padrão não direciona visitantes ao STAGING nem ao domínio futuro indisponível. Os CTAs exibem uma mensagem de pré-lançamento na própria página.

```powershell
npm run build:landing
npm run package:landing
```

Saídas:

- `dist-landing/`: build estático;
- `../toojunto-landing-build.zip`: pacote para `public_html`.

## Landing — produção

Use somente após a disponibilidade de `app.toojunto.com.br` e a autorização comercial:

```powershell
$env:VITE_LANDING_MODE='production'
$env:VITE_LANDING_APP_URL='https://app.toojunto.com.br'
npm run build:landing
npm run package:landing
```

No modo de produção, “Entrar” direciona para `https://app.toojunto.com.br/login` e os CTAs de cadastro para `https://app.toojunto.com.br/cadastro`. O build rejeita outro domínio no modo comercial.

## Publicação na Hostinger

1. Acesse o Gerenciador de Arquivos do plano que atende `www.toojunto.com.br`.
2. Faça backup do conteúdo atual de `public_html`.
3. Envie `toojunto-landing-build.zip` para `public_html`.
4. Extraia o ZIP diretamente em `public_html`; `index.html` deve ficar na raiz, ao lado de `assets/` e `brand/`.
5. Remova o ZIP enviado do servidor após a extração.
6. Confirme HTTPS e teste `/`, favicons, imagem principal, menu, FAQ, abas e CTAs em desktop e mobile.
7. Confirme que a URL canônica publicada é `https://www.toojunto.com.br/`.

Não envie `src/`, `.env`, `node_modules`, Backend, testes ou qualquer outro arquivo do repositório. A publicação comercial continua condicionada aos documentos legais e à revalidação das referências financeiras.
