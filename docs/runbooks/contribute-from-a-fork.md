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

Answer **n** when `pnpm contribute` asks whether you have one. AWS's sign-up opens in your browser, and the command goes on by itself when you finish. If AWS lets you choose a plan, take the **free plan**.

AWS may give the account a single Region, chosen by your country. That is fine: `pnpm contribute` finds it and uses it.

Don't choose *Activate advanced AWS features* later. It can't be undone, and it needs the paid plan.

Use an account that holds nothing else. Code pushed to your fork can do anything in it.

## What it costs: nothing, on the free plan

You don't need to pay to contribute. AWS says a new account on its [free plan](https://docs.aws.amazon.com/awsaccountbilling/latest/aboutv2/free-tier-plans.html) is not charged:

- You get $100 in credits when you sign up, and can earn up to $100 more. Test runs and the encryption key use the credits.
- When the credits run out, or after 6 months, AWS closes the account. It does not start charging.
- You pay only if the account moves to the **paid** plan. Don't upgrade it, and don't join it to an AWS Organization, which upgrades it by itself.

The free plan is for people new to AWS. If you had an account before, AWS may put you on the paid plan. The encryption key is then about $1 a month and each test run costs a little, after any credits. `pnpm contribute` tells you which plan you are on before it sets anything up.

When you are done contributing, on either plan:

```sh
pnpm contribute --remove
```

**No account, or no card?** You can still contribute. Docs, web app and extension changes need no AWS account, and for anything else, open the pull request and say so: a maintainer can run the tests.

## Each change

```sh
git switch -c 123-short-name
git push -u fork HEAD            # the remote's name is in the command's last lines
gh pr create -R jobdeputy/jobdeputy
```

The push runs **Fork integration** in your fork: it deploys a temporary stack, runs the full suite and deletes the stack. On the pull request, **Fork proof** shows the result for your newest commit.

## If something goes wrong

| You see | Do this |
|---|---|
| *This AWS account runs JobDeputy itself* | You signed in to a JobDeputy account. Run `JD_FORK_PROFILE=my-own pnpm contribute` and pick your own |
| **Fork proof** says there is no run | Open your fork's **Actions** tab and allow workflows, then push again |
| **Fork integration** failed or was cancelled (GitHub cancels a waiting run when you push another branch) | Re-run it in your fork. **Fork proof** picks up the new result within about 10 minutes |
| **Fork integration** fails to delete its stack | Re-run it, or run `pnpm contribute --remove` and set up again |
| *Your account runs 10 functions at once* | Normal for a new account. The tests run one file at a time, more slowly. Run `pnpm contribute` again once AWS grants the higher limit it asked for |
| The sign-in expired | Run `pnpm contribute` again |
