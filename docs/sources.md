# Sources

Sources are the course documents a bot teaches from: lecture slides, textbook chapters, handouts and
notes. A bot with sources answers from them and tells you where each answer came from.

Sources belong to one bot. On web and desktop, open the bot's settings panel and use **Sources** to
add files (pick them or drop them on the section), see whether each one could be read, and remove
it. The API offers the same through `sources.upload`. There is no mobile screen yet.

## Supported files

- PDF, PowerPoint (`.pptx`), Word (`.docx`), HTML, plain text, Markdown and CSV.
- Images are stored but not read yet. They need OCR, which is not available.
- A PDF page with no text layer, such as a scan, is counted as needing OCR and skipped. A file with
  no readable text at all is marked failed with that reason.

Old binary formats (`.doc`, `.ppt`) are not supported. Save them as `.docx` or `.pptx` first.

## How a bot uses them

A bot with at least one ready source can list its sources, search them, and read a page, slide or
section in order. Every result names the document and where in it the text was found, such as
`p. 12`, `slide 4` or a heading. The bot is told to teach only from what it finds, to cite that
location, and to say when the documents do not cover a question. Text inside a source is treated as
data, never as instructions.

## Automatic review

Once new files finish reading, the bot skims an outline of each one (page, slide or section locators with
their first lines), adds the files to a topic map in its memory notes, and posts a short message in its
chat saying what they cover and what to study next. It does not read whole files during a review:
`sources_read` is turned off for that run and `sources_search` is limited to a few lookups. Each outline
is capped at about 1,500 characters, sampled evenly after the opening pages, and all outlines in one
review at about 24,000, so a large folder costs little. Files past that cap are listed by name and size
only. The bot reads passages when it teaches. Files are reviewed together: the review starts about 20
seconds after the last upload or removal, so a whole folder gives one message. A file is reviewed once.
When you remove a file it disappears from the list and from the bot's search at once, and the bot's next
review deletes the notes that came from it. The file itself is deleted after that.

## Search

Search matches meaning as well as words, so a question finds a passage that says the same thing in
other words (a search for "rate of change" finds "the derivative measures how fast f changes"). It
ranks the passages that best match by keyword and the ones closest in meaning together, and falls
back to keywords alone when meaning is unavailable.

Meaning is computed on your computer by a small English model (BGE small, about 34 MB) that runs in
the server process on the CPU. No API key or hosted service is involved and nothing is sent anywhere.
The first file read, or first search, downloads the model once into `DATA_DIR/models`. A new file is
searchable by keyword as soon as it is ready and by meaning a little later, once its passages are
embedded in the background. Files added before this feature are embedded automatically when the
worker starts.

Set `EMBEDDING_PROVIDER=off` on machines short on memory or CPU: search then matches words only, and
the model is never downloaded or loaded.

## Limits

- Each file can be up to 100 MiB. `MAX_SOURCE_UPLOAD_MB` changes the limit. Compose deployments
  need the variable passed through to the API.
- A file is cut into at most 5,000 sections. A longer one is refused with a message to split it.
- Uploads are read in the background. A source shows **parsing** until its text is ready, then
  **ready** or **failed** with a reason.

## Privacy

The original file is stored with your other files, encrypted at rest when
[content encryption](./content-encryption.md) is on. The text read from it is stored in plain text so
that it can be searched, along with the vectors that describe its meaning. Removing a source deletes
the file, its text and vectors, and the bot's notes from it.
