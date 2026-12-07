# Flit alert

Get a GitHub Actions run's result on your phone and computers, through your
[Flit](https://flit.here) send URL.

```yaml
- uses: flitzone/notify@v1
  if: always()
  with:
    send-url: ${{ secrets.FLIT_URL }}
    status: ${{ job.status }}
```

When the run fails, your devices show **CI failed on main (3f2a1c9)** at high priority, under the
repository's name. Clicking the alert opens the run.

## Set it up

1. In Flit, open **Devices › Send URL** and make one.
2. In the repository, open **Settings › Secrets and variables › Actions** and add it as a
   repository secret named `FLIT_URL`.
3. Add the step above as the last step of the job.

## Inputs

| Input | What it does |
| --- | --- |
| `send-url` | Your send URL. Required. Pass it from a secret. |
| `status` | The job's status, `${{ job.status }}`. It picks the default text and priority. |
| `text` | The alert's text. By default, the run's result: "CI failed on main (3f2a1c9)". |
| `title` | Shown above the text. By default, the repository: "octo/app". |
| `url` | What clicking the alert opens. By default, the run. |
| `priority` | `low`, `normal` or `high`. By default `high` for a failure, `low` for a cancelled run, `normal` otherwise. |
| `device` | Send to one device only, by its name in Flit, such as `iPhone`. By default, every device gets it. |
| `fail-on-error` | `true` to fail the step when the alert can't be sent. By default the step only warns. |

## Outputs

| Output | What it holds |
| --- | --- |
| `id` | The alert's id. |
| `devices` | How many devices it went to. |

## More examples

Only when something breaks:

```yaml
- uses: flitzone/notify@v1
  if: failure()
  with:
    send-url: ${{ secrets.FLIT_URL }}
    status: failure
```

A deploy, to your phone alone, opening the site:

```yaml
- uses: flitzone/notify@v1
  with:
    send-url: ${{ secrets.FLIT_URL }}
    title: Deploy
    text: ${{ github.ref_name }} is live
    url: https://example.com
    device: iPhone
```

## Without a workflow step

To hear about every workflow's runs without editing any of them, give GitHub your send URL as a
webhook instead. In the repository, open **Settings › Webhooks › Add webhook**. Paste the send URL
as the payload URL, choose **Let me select individual events**, and tick only **Workflow runs**.
Flit sends one alert per run when it finishes, in the same words, with failures at high priority.

The step is still the better choice in three cases:

- **Admin access:** a webhook needs it; a workflow step needs only write access.
- **When it sends:** the step can send only on failure, or say something of its own, like "the
  deploy is live". A webhook sends every finished run, passed ones included.
- **Privacy:** the step sends only its text, title and link. A webhook sends GitHub's whole event,
  commit messages and names included, through Flit's server.

To send a webhook's alerts to one device, or quietly, add the field to the URL you paste:
`…/u/YOUR-SEND-URL?device=iPhone&priority=low`.

## When it can't send

A notification shouldn't break a build. When the alert can't be sent, the step logs a warning
saying why, and the job carries on. Set `fail-on-error: true` to fail the step instead. After a
network error or a server error, the step tries once more.

Runs for pull requests from forks don't get your secrets. In those runs the step warns that
`send-url` is empty, and the job carries on.

## What it sends, and who can read it

The step posts the text, the title and the link over HTTPS, and nothing else from the run. The send
URL is masked in the log.

What you send to a send URL passes through Flit's server, which reads it for a moment, encrypts a
copy for each of your devices, and keeps only those copies. So keep secrets and private details
out of the text. Anyone who has your send URL can send you alerts, but can't read anything. If it
gets out, make a new one in **Devices › Send URL**; the old one stops working at once.

## Free and Pro

On Flit Free, a send URL takes 50 alerts a day. Flit Pro takes more.

## Develop

No dependencies: the action runs on GitHub's own Node 24.

```sh
node --test '*.test.mjs'
```
