# Backend - Gestão para Advogados

API REST para o sistema de gestão de escritórios de advocacia.

## Funcionalidades

- Autenticação JWT (login/registro)
- Área de membros com controle de acesso
- Upload e streaming de vídeos protegidos
- Integração com Mercado Pago
- Envio de e-mails

## Deploy no Railway

1. Crie um repositório no GitHub com estes arquivos
2. No Railway, crie novo projeto → Deploy from GitHub repo
3. Configure as variáveis de ambiente:
   - `JWT_SECRET`
   - `EMAIL_USER`
   - `EMAIL_PASS`
4. Deploy automático

## Variáveis de Ambiente

```env
JWT_SECRET=sua-chave-secreta
EMAIL_USER=felipedreyer@gmail.com
EMAIL_PASS=sua-senha-app-gmail
NODE_ENV=production
PORT=3001
```

## Endpoints

### Autenticação
- `POST /api/auth/register` - Criar conta
- `POST /api/auth/login` - Login
- `GET /api/auth/me` - Dados do usuário

### Curso
- `GET /api/course/modules` - Listar módulos e aulas
- `POST /api/course/lessons/:id/complete` - Marcar aula concluída

### Admin
- `POST /api/admin/upload-video` - Upload de vídeo
- `GET /api/admin/users` - Listar usuários
- `POST /api/admin/grant-curso-access` - Liberar acesso

## Admin Padrão

Email: felipedreyer@gmail.com
Senha: 1982@Felipe
