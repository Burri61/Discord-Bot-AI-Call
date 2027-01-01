# Moderación de voz para Discord en español e inglés

[Windows x64](https://github.com/Burri61/Discord-Bot-AI-Call/releases/download/v1.1.0/Discord-Mod-Bot-Windows-x64.zip) · [Linux x64](https://github.com/Burri61/Discord-Bot-AI-Call/releases/download/v1.1.0/Discord-Mod-Bot-Linux-x64.tar.gz)

1. Descomprime todo. En Windows abre **Start.cmd**. En Linux ejecuta **Start.sh** o escribe `sh Start.sh` en la carpeta. La primera vez se descargan unos 932 MiB. Deja la consola abierta.
2. En el [portal de Discord](https://discord.com/developers/applications), crea una aplicación y abre **Bot**. Activa **Message Content Intent**, guarda y copia el token del bot. Si ya tienes uno, úsalo sin regenerarlo.
3. En el [panel local](http://127.0.0.1:3847), pega el token en **Discord setup** y pulsa **Save and connect**. Usa **Add bot to your server** para invitarlo si es necesario.
4. Añade «paraguas azul» en **Rules**, avisa a los participantes y pulsa **Join and listen**. Di la frase y revisa **Live feed → Matches**.

Por defecto solo marca coincidencias. Para desconectar a quien diga una frase, concede **Mover miembros** y elige **Disconnect from voice**. Se aplica a todos los canales que escucha. Prueba primero las reglas, porque Whisper puede equivocarse.

**Game mode** reduce la carga mientras juegas. **Text to speech → Install Spanish voices** instala las voces opcionales. **Exit** detiene el programa.

Para actualizar, cierra el bot y copia `.env`, `data/` y `whisper/models/` a la nueva carpeta antes de abrirla. No compartas el token, las reglas ni el historial.
