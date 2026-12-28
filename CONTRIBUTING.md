# Contributing

Thank you for wanting to help. The most useful thing you can bring is a machine that LG Laundry doesn't know well yet, and you don't
have to write any code for that.

Everybody who takes part here follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Report a problem

Open the setup app first and go to the step that doesn't work, because it finds most problems and says how to fix them.
[Troubleshooting](docs/troubleshooting.md) has the rest. If you're still stuck, [open an
issue](https://github.com/tylerfeldstein/lg-laundry-local/issues/new/choose) and add the log that the form asks for.
[The log](docs/logs.md#share-it) says what is in it and what is left out.

A security problem doesn't belong in an issue, where everybody can read it. [The security policy](SECURITY.md) says where to
send it.

## Add your model

The setup app shows you the codes of your washer or dryer, lets you name them, and makes a file from your answers that you can offer as
a pull request. [Add your model](docs/other-models.md) goes through it. If the app can't finish the file, save it anyway and attach it to
an issue, and someone else can go on with it.

Please send only what you saw on your own machine. A code without a name shows as unknown, and the next owner can name it, but a wrong
name is shown to everybody. [Adding a model](docs/developers/adding-a-model.md) is what I go through when a file arrives.

## Change the code

1. For anything larger than a small fix, open an issue first, so that we agree on it before you spend an evening on it.
2. Fork the repository and make a branch. The table under [Repository](README.md#repository) says what is where, and
   [the setup app's own page](setup-tool/README.md#development) shows how to try it without a machine.
3. Run the tests that fit your change:

   | You changed | Run |
   |---|---|
   | The integration or a model file | `pip install pytest cryptography aiohttp` once, then `python3 -m pytest -q tests/unit` |
   | The setup app | `pnpm typecheck`, `pnpm lint` and `pnpm test` in `setup-tool` |
   | The connection between a machine and Home Assistant | `python3 tests/end-to-end/run.py`, which needs Docker |
   | The setup from start to finish | `python3 tests/end-to-end/web.py`, which needs Docker |

4. Change the guides along with the code if they describe what you changed.
5. Open a pull request with one change in it, and say what you tried and on which machine.

Keep serial numbers, complete machine ids, addresses, the name of your Wi-Fi, keys and certificates out of what you send.

Leave the version number as it is. It goes up once for each release, and [Versions and releases](docs/developers/releasing.md) says which
part of it.

LG Laundry only reads what the machines say, and it works without a cloud or an account. I can't take a change that sends data out of
the home.

## License

By sending a pull request you agree that your change is released under the [GNU General Public License v2](LICENSE), like the rest. If you
took something from another project, say which one, so that its license can be checked and its authors named.
