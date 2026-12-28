# Contribute from a fork

Your change is tested in your own AWS account before anyone here looks at it. One command sets that up ([0037](../decisions/0037-contribute-from-a-fork.md)).

**Only changing docs, the web app or the extension?** Skip this page. Those changes need no AWS account: fork, push, open a pull request.

## Set up, once

You need [Git](https://git-scm.com), Node 22 with pnpm ([CONTRIBUTING](../../CONTRIBUTING.md#development-setup)), and a Mac, Linux or WSL terminal. Then:

```sh
git clone https://github.com/jobdeputy/jobdeputy.git && cd jobdeputy
pnpm install
pnpm contribute
```

It asks before it changes anything, and does the rest:

| Step | What you do | What it does |
|---|---|---|
| 1. Your fork | Sign in to GitHub in the browser | Makes the fork and adds it as a git remote |
| 2. Your AWS account | Sign in to AWS in the browser; create an account first if you have none | Checks that the account is right for this |
| 3. Connect them | Wait about 5 minutes | Adds the role your fork uses, test users and an encryption key, and saves the role as your fork's secret |
| 4. A first test run | Perhaps click GitHub's button that allows workflows in a new fork | Starts the full suite |

There is no AWS key to create, copy or paste. If it stops part way, run it again.

### If you have no AWS account

Only you can create it: AWS asks for your details, and may ask for a card. On the [sign-up page](https://aws.amazon.com/resources/create-account/), choose the **advanced** sign-up and the **paid** plan. The free plan leaves out GuardDuty, which the tests use to scan uploaded files. New accounts get credits on either plan.

Use an account that holds nothing else. Code pushed to your fork can do anything in it.

## Each change

```sh
git switch -c 123-short-name
git push -u fork HEAD            # the remote's name is in the command's last lines
gh pr create -R jobdeputy/jobdeputy
```

The push runs **Fork integration** in your fork: it deploys a temporary stack, runs the full suite and deletes the stack. On the pull request, **Fork proof** shows the result for your newest commit.

## What it costs

The encryption key is about $1 a month. Everything else is paid per use, and a test stack exists only while its tests run. To stop paying:

```sh
pnpm contribute --remove
```

A [budget alert](https://console.aws.amazon.com/billing/home#/budgets) of a few dollars is worth the minute it takes.

## If something goes wrong

| You see | Do this |
|---|---|
| *This AWS account runs JobDeputy itself* | You signed in to a JobDeputy account. Run `JD_FORK_PROFILE=my-own pnpm contribute` and pick your own |
| *This account is on AWS's free plan* | Move it to the paid plan on the page that opens, then run the command again |
| **Fork proof** says there is no run | Open your fork's **Actions** tab and allow workflows, then push again |
| **Fork integration** failed or was cancelled (GitHub cancels a waiting run when you push another branch) | Re-run it in your fork. **Fork proof** picks up the new result for 90 minutes; after that, close and reopen the pull request |
| **Fork integration** fails to delete its stack | Re-run it, or run `pnpm contribute --remove` and set up again |
| The sign-in expired | Run `pnpm contribute` again |
