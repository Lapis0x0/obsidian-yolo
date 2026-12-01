<h1 align="center">YOLO</h1>
<p align="center">
  Asistente de IA nativo de agentes para Obsidian: chat, escritura, base de conocimiento y orquestación, todo en un solo lugar.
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
  <a href="./README.md">English</a> | <a href="./README_zh-CN.md">简体中文</a> | <a href="./README_it.md">Italiano</a> | <b>Español</b>
</p>

<p align="center">
  <a href="./documentation/en/README.md"><b>Documentación</b></a> | <a href="./documentation/en/getting-started.md">Primeros pasos</a> | <a href="./documentation/en/faq.md">FAQ</a> <sub>(en inglés)</sub>
</p>

<p align="center">
  <a href="https://discord.gg/d8EHm48ppU">
    <img src="https://img.shields.io/badge/Discord-Join_the_community-5865F2?style=flat-square&logo=discord&logoColor=white" alt="Join the Discord community">
  </a>
</p>

> [!NOTE]
> YOLO ya no está en el directorio oficial de complementos de la comunidad de Obsidian. El desarrollo sigue con normalidad. Los usuarios nuevos pueden instalarlo con [BRAT o descarga manual](#instalación-y-actualizaciones); las instalaciones existentes siguen funcionando. Consulta [Por qué YOLO no está en el directorio de la comunidad](#por-qué-yolo-no-está-en-el-directorio-de-la-comunidad).

## Sponsors

<table>
<tr>
<td width="200" align="center" valign="middle">
  <a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO">
    <img src="./assets/sponsor-sidrune.png" alt="Sidrune AI" width="163">
  </a>
</td>
<td valign="middle">
  ¡Gracias a <b><a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO">Sidrune AI</a></b> por patrocinar este proyecto! Sidrune AI es un servicio de retransmisión de API que ayuda a desarrolladores individuales y empresas a acceder y gestionar los principales modelos de IA del mundo mediante una API unificada. La planificación dinámica en varias rutas mejora la disponibilidad, y el rendimiento de los modelos, los tiempos de respuesta y los costes son transparentes. Con Fable 5.1, Sidrune AI permite ahorrar hasta aproximadamente un 90 % frente a los precios de la API oficial de Claude. Regístrate a través de este enlace y recibe 3 $ en crédito de API gratuito.
  <br><br>
  <a href="https://fluxionai.space/register?source=github&amp;campaign=github-sidrune-yolo&amp;promo=SDRYOLO"><b>Regístrate en Sidrune AI →</b></a>
</td>
</tr>
</table>

## Novedades

- **`1.6`**
  - **Modelos de embedding locales on-device y múltiples bases de conocimiento**: indexa sin ninguna clave API, divide y gestiona las bases de conocimiento de forma independiente, y deja que el Agente elija automáticamente la correcta por su nombre.
  - **Chat por CLI**: en escritorio puedes controlar desde la misma interfaz de chat el Claude Code, Codex, Hermes, Pi o Grok CLI con el que ya has iniciado sesión.
  - **El nuevo Modo de Aprendizaje**: convierte cualquier tema y material de referencia en un proyecto de aprendizaje personalizado con esquemas estructurados, puntos de conocimiento, tarjetas de estudio y un mapa de conocimiento interactivo, respaldado por la repetición espaciada FSRS y la importación de `.apkg` de Anki para un repaso sostenible a largo plazo.

- **`1.5`**: Presenta un nuevo runtime de Agente que convierte la IA de simples preguntas y respuestas en colaboración activa, con llamada completa a herramientas, MCP, Skills, Bash de escritorio, subagentes y búsqueda web, además de un contexto y una memoria más inteligentes para sesiones largas, RAG híbrido renovado, reconocimiento de foco/PDF y chat multiventana con Agentes en segundo plano.

## Lo más destacado

<table>
<tr>
<td width="50%" align="center"><b>Una experiencia de Agente completa | Usa Codex / Claude Code dentro de Obsidian</b></td>
<td width="50%" align="center"><b>Convierte el conocimiento de tu Vault en dominio duradero</b></td>
</tr>
<tr valign="top">
<td align="center"><img src="./assets/agent.webp" alt="Agent" width="100%"></td>
<td align="center"><img src="./assets/learning-mode.gif" alt="Learning Mode" width="100%"></td>
</tr>
<tr valign="top">
<td align="center">Ve más allá de las respuestas. YOLO entiende y trabaja directamente con tu Vault, llama a herramientas y servidores MCP, y usa Skills para hacer trabajo real a tu manera. En escritorio puedes cambiar con un clic a un agente CLI compatible con el que ya has iniciado sesión y dejar que trabaje directamente en tu Vault.</td>
<td align="center">Convierte temas y material de origen en un sistema de aprendizaje personal, y luego usa tarjetas y el repaso con FSRS para pasar de notas guardadas a conocimiento duradero.</td>
</tr>
<tr>
<td colspan="2" align="center"><b>YOLO Whiteboard | Una implementación de alto rendimiento de Obsidian Canvas</b></td>
</tr>
<tr>
<td colspan="2" align="center"><img src="./assets/whiteboard.gif" alt="YOLO Whiteboard" width="100%"></td>
</tr>
<tr>
<td colspan="2" align="center">Por ahora, piénsalo como un Obsidian Canvas de varias a decenas de veces más rápido. Pronto llegarán más funciones que amplían las fronteras entre la IA y el pensamiento humano.</td>
</tr>
</table>

## Funciones

Además de las capacidades principales anteriores, YOLO también ofrece:

| Función | Descripción |
|---------|-------------|
| 🖥️ Agente CLI (escritorio) | Reutiliza un agente CLI compatible con el que ya has iniciado sesión en tu equipo, incluidos Claude Code, Codex, Hermes, Pi y Grok, directamente dentro de Obsidian |
| 🔌 Soporte de agentes externos | Conecta clientes MCP como Hermes y OpenClaw a la búsqueda en el Vault de YOLO, o delega tareas a un Agente YOLO configurado |
| ⚡ Quick Ask | Pregunta, edita y continúa escribiendo sin salir del editor |
| 🔎 RAG del Vault | Recupera información en todo tu Vault para obtener respuestas basadas en tus propias notas |
| 🪟 Chat multiventana | Ejecuta distintas tareas y contextos en paralelo en ventanas de chat independientes |
| 🧠 Sistema de memoria | Permite que YOLO recuerde preferencias, hábitos y contexto a largo plazo para conversaciones más coherentes |
| 🪡 Cursor Chat | Añade contexto con un clic, la conversación al alcance de tu mano |
| ⌨️ Autocompletado con Tab | Autocompletado en tiempo real con IA para una escritura más fluida y natural |
| 🎛️ Soporte multimodelo | OpenAI, Claude, Gemini, DeepSeek y otros modelos populares, cambia libremente |
| 🌍 i18n | Soporte multilingüe nativo |

## Instalación y actualizaciones

### Instalar con BRAT (recomendado, escritorio y móvil)

[BRAT](https://obsidian.md/plugins?id=obsidian42-brat) es un complemento del directorio oficial de la comunidad que instala complementos desde GitHub y los mantiene actualizados.

1. Abre **Ajustes → Complementos de la comunidad → Explorar**, busca **BRAT**, instálalo y actívalo
2. En los ajustes de BRAT, haz clic en **Add beta plugin** e introduce `Lapis0x0/obsidian-yolo`
3. Activa **YOLO** cuando se haya instalado. A partir de ahí, BRAT buscará actualizaciones

### Instalación manual

1. Descarga `main.js`, `manifest.json` y `styles.css` de la [última versión](https://github.com/Lapis0x0/obsidian-yolo/releases/latest)
2. Crea la carpeta `<vault>/.obsidian/plugins/yolo/`
3. Pon los tres archivos en ella y luego recarga y activa **YOLO** en **Ajustes → Complementos de la comunidad**

### ¿Ya usas YOLO?

- El complemento, tus ajustes y tus datos no cambian.
- **Escritorio**: el actualizador integrado de YOLO sigue actualizando tanto el complemento como sus módulos. Puedes cambiarlo en **Ajustes → YOLO → Other → Updates**.
- **Móvil**: los módulos se siguen actualizando desde la app, pero el complemento principal no se actualiza solo. Añade `Lapis0x0/obsidian-yolo` con BRAT como se explica arriba.

### Primeros pasos

1. Configura una clave de API en los ajustes del complemento ([OpenAI](https://platform.openai.com/api-keys) / [Anthropic](https://console.anthropic.com/settings/keys) / [Gemini](https://aistudio.google.com/apikey) / [Groq](https://console.groq.com/keys)), o inicia sesión con tu propio ChatGPT OAuth / Gemini OAuth
2. Abre la barra lateral para empezar a chatear, o escribe `@` en el editor para probar Quick Ask

> [!WARNING]
> YOLO no puede funcionar junto con [Smart Composer](https://github.com/glowingjade/obsidian-smart-composer). Desactiva o desinstala Smart Composer antes de usar YOLO.

## Por qué YOLO no está en el directorio de la comunidad

En resumen: YOLO descarga sus módulos y componentes de ejecución cuando hacen falta, y eso choca con las nuevas reglas de revisión de Obsidian. Decidimos mantener este diseño.

<details>
<summary>Leer la explicación completa</summary>

**Qué pasó**

A finales de noviembre de 2026, tras introducir nuevas comprobaciones de revisión automáticas, Obsidian retiró YOLO del directorio oficial de complementos de la comunidad. **Los motivos son dos: el actualizador automático integrado de YOLO en escritorio y la descarga bajo demanda de módulos y componentes de ejecución. Ambos chocan con la regla de Obsidian que prohíbe a los complementos instalarse o actualizarse a sí mismos o a sus dependencias.**

Un directorio oficial da servicio a todos los usuarios de Obsidian, así que necesita que todo el código que ejecuta un complemento se revise en el momento del envío, no que se descargue después de instalarlo. **Entendemos el equilibrio que hay detrás de esa regla.**

**Por qué YOLO separa módulos y componentes**

YOLO tiene muchas funciones, pero la mayoría de la gente solo usa algunas. No queríamos que se convirtiera en un único complemento enorme que todo el mundo tenga que descargar entero, así que lo dividimos en partes que añades cuando las necesitas:

- El **complemento principal** incluye las funciones que usa casi todo el mundo, como el chat y la ayuda para escribir, y tratamos de que siga siendo ligero.
- Los **módulos** son funciones más grandes e independientes, como la pizarra (Whiteboard). Si la quieres, la instalas desde los ajustes. Si no, no ocupa espacio, y puedes desactivarla o desinstalarla cuando quieras.
- Los **componentes de ejecución** son las dependencias pesadas que hay detrás de algunas funciones, como el análisis de PDF o el motor que ejecuta los modelos de embeddings locales. Solo se descargan la primera vez que usas esas funciones. Solo el motor de embeddings locales ocupa unos 27 MB, y si nunca usas embeddings locales, nunca lo descargas.

Qué significa para ti:

- El complemento sigue siendo ligero, y solo gastas espacio y datos en lo que usas.
- Los módulos se actualizan por su cuenta. Un arreglo en la pizarra no tiene que esperar a la siguiente versión del complemento.

**Qué supondría cumplir las reglas**

Con las nuevas reglas, todo el código que ejecuta un complemento tiene que estar en el `main.js` revisado en el envío. Para YOLO quedan dos opciones:

- **Meterlo todo en `main.js`**: `main.js` ya ocupa unos 5,8 MB. Volver a incluir todos los módulos y componentes de ejecución añadiría más de 9 MB de código para cada usuario, además de un archivo WASM de unos 27 MB para los embeddings locales, uses o no esas funciones. Cualquier pequeño arreglo en un módulo o componente obligaría además a publicar de nuevo todo el complemento.
- **Eliminar esas funciones**: las bases de conocimiento locales, el análisis de PDF y la pizarra desaparecerían, y YOLO quedaría muy limitado.

No queríamos ninguna de las dos, así que YOLO mantiene su diseño actual y deja el directorio oficial.

**Qué puedes comprobar por tu cuenta**

Fuera del directorio oficial no hay ninguna revisión de Obsidian que avale el complemento, así que **usar YOLO depende de que confíes en este repositorio**. Esto es lo que puedes comprobar:

- **Fuentes fijas**: los módulos y componentes de ejecución solo se descargan del catálogo que mantenemos nosotros, nunca de repositorios de terceros cualesquiera.
- **Comprobaciones de integridad**: cada archivo descargado tiene que pasar una comprobación SHA-256 antes de usarse.
- **Código abierto**: el código del complemento, los módulos y los componentes de ejecución está todo en este repositorio. El propio escáner de Obsidian confirmó que el `main.js` publicado coincide byte a byte con el código fuente.

</details>

## Hoja de ruta

- [x] Búsqueda con IA en el Vault mejorada y más potente
- [x] Agente en segundo plano (automatización de tareas de larga duración)
- [x] Orquestación multiagente (mediante subagentes)
- [x] Modo de Aprendizaje — una vista de estudio dedicada
- [ ] Modo de Anotación — anotaciones y sugerencias de IA en tiempo real sobre las notas
- [ ] Asistente integrado — un ayudante fijado en una esquina para configuración/agentes, con compactación automática y tareas programadas
- [x] Mejor pizarra con IA
- [ ] Entrada de voz y notas de reuniones

## Documentación

La documentación completa para usuarios está en **[documentation/en](./documentation/en/README.md)**: desde la primera configuración hasta MCP, Skills y agentes CLI.

Disponible en [English](./documentation/en/README.md), [简体中文](./documentation/zh-CN/README.md) e [Italiano](./documentation/it/README.md). La traducción al español aún no está disponible.

## Comentarios y problemas

¿Encontraste un error, algo confuso o tienes una idea? Abre un issue:

🐛 [Reportar un error](https://github.com/Lapis0x0/obsidian-yolo/issues/new?template=bug_report.yml) · ✨ [Solicitar una función](https://github.com/Lapis0x0/obsidian-yolo/issues/new?template=feature_request.yml)

Lo que ayuda:

- Reportes de errores con una reproducción clara (versión de Obsidian, sistema operativo, versión del complemento, qué hiciste y qué ocurrió)
- Reportes del tipo "probé X y obtuve Y": fricciones de UX, textos confusos, documentación rota, traducciones desactualizadas
- Ideas de funciones concretas ligadas a un caso de uso real ("cuando hago A, quiero B porque C")

Busca primero en los issues existentes para evitar duplicados.

## Contribuir

Toda forma de contribución es bienvenida: reportes de errores, mejoras en la documentación, mejoras de funciones.

**Abre primero un issue para discutir la viabilidad y la implementación de funciones importantes.**

Consulta [CONTRIBUTING.md](./CONTRIBUTING.md) para la guía completa: qué aceptamos, la política de PR asistidos por IA, las pautas de tamaño y la configuración de desarrollo.

## Agradecimientos

Gracias a [Smart Composer](https://github.com/glowingjade/obsidian-smart-composer) por el trabajo original: sin ellos, YOLO no existiría.

Un agradecimiento especial a [Kilo Code](https://kilo.ai) por su patrocinio. Kilo es una plataforma de asistente de codificación con IA de código abierto con más de 500 modelos de IA, que ayuda a los desarrolladores a construir e iterar más rápido.

<p align="center">
  <a href="https://kilo.ai" target="_blank">
    <img src="https://img.shields.io/badge/Sponsored_by-Kilo_Code-FF6B6B?style=for-the-badge" alt="Sponsored by Kilo Code" height="30">
  </a>
</p>

## Apoyo

Si YOLO te resulta valioso, considera apoyar el proyecto:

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

Los registros de desarrollo se actualizan regularmente en el [blog](https://www.lapis.cafe).

## Licencia

[Licencia MIT](LICENSE)

## Historial de estrellas

[![Star History Chart](https://star-history.dera.page/svg?repos=Lapis0x0/obsidian-yolo&type=Date)](https://star-history.dera.page/#Lapis0x0/obsidian-yolo&type=date)
