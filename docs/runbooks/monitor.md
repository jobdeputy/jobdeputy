# Runbook: the monitor account (#250)

Every shared stack (each prod cell, and `jobdeputy-dev-iad`) has a monitor account that signs in after each deploy and reads its own data ([0029](../decisions/0029-monitor-account-after-each-deploy.md), [testing](../testing.md#monitor-checks-250-layer-2)):

- `monitor@jobdeputy.com`, in the `monitor` Cognito group.
- Its password is in the SecureString named by the stack's `MonitorPasswordParameter` output.
- It signs in through the `monitor` app client, whose ID is the `MonitorClientId` output.

Never put anyone else in the `monitor` group, and never use the account by hand for anything but these steps.

## The monitor checks failed

**Deploy dev** (or, later, the prod pipeline) failed at *Monitor checks*. The log has one line per check; the first `FAIL` says where.

| First failure | Likely cause | What to do |
|---|---|---|
| `Stack outputs` | The stack has no monitor (a PR or personal stack), or the deploy didn't finish | Check `JD_STACK`, then the deploy step above it |
| `Monitor password`: `ParameterNotFound` | The parameter was deleted, or the pool was replaced | [Reset the password](#reset-the-password) |
| `Monitor password` or `Monitor sign-in`: `AccessDenied…` | The deploy role may not read the password or sign in | Dev: the maintainer's step in 0029 is still to do (the step skips until then, unless the skip was removed). Prod: the role lost a right; compare it with 0029 |
| `Monitor sign-in`: `NotAuthorizedException` | The password in SSM no longer matches Cognito (set by hand, or a half-done reset) | [Reset the password](#reset-the-password) |
| `Monitor sign-in`: `UserNotFoundException` | The account was deleted | [Make it again](#make-the-account-again) |
| `Monitor sign-in`: "the token is not the monitor's" | The login left the `monitor` group, or the output names another client | Put it back in the group (below), and check the client |
| A read (`GET /me…`) | The deploy broke that route, its function's rights, or a table | Treat it as a failed deploy: the route's Lambda logs (API Gateway's `requestId`), then the change that broke it; revert if unsure |
| `DELETE /me is refused` or `A route off its list is refused` | The API no longer holds the monitor's token to its routes | A security regression: fix before the next deploy (`callerFromEvent`, `me.ts`) |

Put the login back in its group (it is only ever in that one):

```sh
aws cognito-idp admin-add-user-to-group --user-pool-id <UserPoolId> \
  --username monitor@jobdeputy.com --group-name monitor --profile <stage profile>
```

## Reset the password

The usual way is a deploy: raise `MONITOR_REVISION` in `infra/lib/constructs/auth.ts` in a PR. On the next deploy the stack sets a fresh password and writes it to the parameter.

By hand (an admin, when a deploy can't wait). It sets a new random password in Cognito first, then the parameter, and never prints it:

```sh
STACK=jobdeputy-dev-iad PROFILE=jobdeputy-dev-iad
out() { aws cloudformation describe-stacks --stack-name "$STACK" --profile "$PROFILE" \
  --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue | [0]" --output text; }
POOL=$(out UserPoolId) PARAM=$(out MonitorPasswordParameter)
PW=$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n')
aws cognito-idp admin-set-user-password --user-pool-id "$POOL" --username monitor@jobdeputy.com \
  --password "$PW" --permanent --profile "$PROFILE"
aws ssm put-parameter --name "$PARAM" --type SecureString --value "$PW" --overwrite \
  --profile "$PROFILE" >/dev/null
unset PW
```

Then run the checks again (re-run the workflow, or `JD_STACK=$STACK AWS_PROFILE=$PROFILE pnpm --filter @jobdeputy/smoke-tests monitor`).

## Make the account again

If the login was removed (an operator's deletion request, or by hand), the deploy doesn't make it again by itself: the stack only acts when its resource changes. Raise `MONITOR_REVISION` in a PR; the next deploy makes the login, puts it in the group, and sets a fresh password.

If a deploy fails with "A login with the monitor's address exists but is not in the monitor group", someone else's login holds the address. The deploy never takes it over. Find out who made it (CloudTrail, `AdminCreateUser` or `SignUp`). Remove it through the [deletion runbook](account-deletion.md) if it isn't a real person's, then deploy again.

## Deleting it

`DELETE /me` always refuses the monitor (403 `monitor-account`). It goes with its pool when a stack is deleted (prod pools are retained). To remove it from a stack that keeps running, first stop the stack from making it (a PR that turns `monitor` off for that stage), then follow the [deletion runbook](account-deletion.md) with its `sub`.
