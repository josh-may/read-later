# Read Later

Keep separate queues for reading and listening. Start with Node.js 24 and run `npm start` from the project directory. No packages to install.

Open http://127.0.0.1:5187, choose Reading or Listening, then enter a title or paste a URL and select Add. Check an item to archive it. Uncheck it in the archive to bring it back.

The server binds to localhost and saves your lists in `.local/items.sqlite`. Set `DATA_DIR` to change the storage folder or `PORT` to change the port. Run `npm test` to test the API.

For phone access, put an authenticated HTTPS reverse proxy in front of the server, preserve the Host header, then open the private URL and choose Add to Home Screen. The app has no built-in login. Anyone with access can view and change the lists.
