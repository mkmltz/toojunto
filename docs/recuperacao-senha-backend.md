# Recuperação de senha · operação do Backend

Configure `PASSWORD_RECOVERY_SECRET` com pelo menos 32 caracteres gerados aleatoriamente e use o mesmo segredo dedicado em todas as réplicas. Sem o segredo, as rotas retornam 503. A rotação reinicia na prática os limites vigentes. Configure `FORWARDED_ALLOW_IPS` no Uvicorn com os endereços ou redes restritas dos proxies efetivamente confiáveis. O proxy de entrada deve remover valores encaminhados pelo cliente ou acrescentar o IP real à cadeia confiável. Verifique em cada ambiente que clientes distintos produzem chaves de limite distintas.

Use `PUBLIC_APP_URL=http://localhost:5173` em DEV, `https://www.toojunto.com` em STAGING e `https://app.toojunto.com.br` em produção. O construtor usa essa origem para montar `/reset-password#token=<token>`.

## Fila

O worker reserva o menor ID disponível com `SKIP LOCKED` e confirma a transação antes de emitir o token. O par ID e número da tentativa identifica a reserva. O token original existe em memória. Antes de chamar SMTP, o worker revalida a reserva, a conta e o token, e grava o estado `sending` e uma entrega `PENDENTE` na mesma transação. O envio ocorre após o commit, com as conexões de banco devolvidas ao pool.

A confirmação da alteração entra na fila na mesma transação da troca de senha. Seus estados ativos usam prefixo `c_` e ela tem o evento próprio `PASSWORD_RESET_COMPLETED`. Uma solicitação posterior de recuperação invalida os links anteriores, preservando a confirmação de uma alteração já realizada.

| Estado | Próximo passo |
|---|---|
| `pending` / `c_pending` | Reservar quando disponível |
| `leased` / `c_leased` / `issued` | Revalidar e preparar o envio. Reserva expirada pode ser retomada com novo número de tentativa |
| `sending` / `c_sending` | Aguardar resultado do provedor. Reserva vencida vai para conciliação |
| `done` | Entrega confirmada ou solicitação sem destinatário elegível |
| `cancelled` / `expired` / `failed` | Encerrado por substituição, prazo ou falha definitiva |
| `indeterminate` | Preservado para conciliação, sem reenvio automático |

Após rejeição SMTP confirmada, o worker invalida o token daquela tentativa se ainda estiver ativo. O trabalho volta a ficar disponível após o intervalo configurado se ainda estiver elegível, com prazo e tentativas restantes. O próximo envio gera outro token. Um timeout ou uma interrupção após a gravação do marcador de envio fica em conciliação, inclusive se nenhuma mensagem tiver saído. O log contém ID e tentativa, suficientes para consultar o registro de entrega.

Na conciliação, localize a entrega pela chave `password-recovery:<job_id>:<tentativa>`. Compare destinatário, evento e horário com os registros autorizados do provedor. Preserve a evidência de aceite, rejeição ou resultado inconclusivo no atendimento operacional, sem copiar o conteúdo do e-mail. Mesmo se a rejeição for confirmada depois, encaminhe o usuário para uma nova solicitação, sujeita ao rate limit. O link original expira 30 minutos após a emissão. O worker preserva casos indeterminados até resolução operacional autorizada. SMTP não fornece garantia de entrega exatamente uma vez.

## Execução e limpeza

O processo tem habilitação explícita por `RECOVERY_WORKER_ENABLED`, cujo padrão é `false`. Em ambiente local autorizado com capturador SMTP, execute a partir de `backend`:

```text
python -m app.jobs.password_recovery --once
python -m app.jobs.password_recovery
```

`--once` processa um lote limitado. O modo contínuo trata SIGINT e SIGTERM e termina o trabalho em andamento. O serviço Compose `password-recovery-worker` reutiliza a definição de build do Backend e exige seleção do perfil `password-recovery` além da habilitação do processo. A validação local do arquivo pode usar `docker compose -f docker-compose.prod.yml --profile password-recovery config --services`.

| Variável | Padrão |
|---|---|
| `RECOVERY_POLL_SECONDS` | 5 segundos |
| `RECOVERY_BATCH_SIZE` | 20 trabalhos |
| `RECOVERY_MAX_ATTEMPTS` | 3 reservas por trabalho, incluindo retomadas |
| `RECOVERY_RETRY_SECONDS` | 30 segundos |
| `RECOVERY_MAX_AGE_SECONDS` | 900 segundos a partir da solicitação |
| `RECOVERY_LEASE_SECONDS` | 120 segundos, ajustável entre 60 e 120 |
| `RECOVERY_CLEANUP_SECONDS` | 3600 segundos |
| `RECOVERY_CLEANUP_BATCH` | 100 registros por tabela por execução |
| `RECOVERY_JOB_RETENTION_DAYS` | 30 dias após finalização |

A limpeza idempotente preserva os trabalhos ativos e em conciliação. Remove em lotes tokens inutilizáveis há pelo menos 30 dias, trabalhos finalizados após a retenção e contadores com janela vencida. As tabelas de notificações e entregas históricas ficam fora da limpeza.

## Checklist de homologação em STAGING

- Confirmar autorização operacional, revisão Alembic, origem pública `https://www.toojunto.com` e perfil do worker.
- Validar TLS e timeout SMTP, remetente, segredo independente e proxies confiáveis.
- Verificar multipart, CTA, logomarca, redirecionamento para o app e ausência de token nos logs. Usar destinatário de teste autorizado.
- Confirmar que cancelamento, retentativa, conciliação, encerramento e limpeza são visíveis por ID de trabalho e tentativa.
- Verificar ausência de alternância de versão que ignore revogação de sessões e manter o cron financeiro independente.

## Uniformidade e rollback

As respostas 202 têm piso de 100 ms medidos com relógio monotônico. O teste local alterna três pedidos de cada tipo e exige diferença inferior a 75 ms entre as medianas, margem para escalonamento e I/O. Essa medição cobre o ambiente local. Contenção de banco acima do piso pode aumentar a latência e deve ser medida com a topologia real antes de habilitar o serviço.

Valide downgrade apenas em schema descartável. Reinstalar código que ignora `auth_version` pode revalidar JWTs revogados ainda dentro de sua validade. Preserve o schema aditivo e a verificação da versão de sessão em qualquer rollback operacional.
