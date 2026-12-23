// Account administration from the command line, against the server's database:
//   npm run admin -- users
//   npm run admin -- add <email> <password> [free|pro]
//   npm run admin -- plan <email> <free|pro>
//   npm run admin -- remove <email>
import { hashPassword } from "./auth";
import { loadConfig } from "./config";
import { Db } from "./db";
import { isPlanId } from "./plans";

const [command, email, ...rest] = process.argv.slice(2);
const db = new Db(loadConfig().databasePath);
const fail = (message: string) => {
  console.error(message);
  process.exit(1);
};

switch (command) {
  case "users":
    console.table(db.users());
    break;
  case "add": {
    const [password, plan = "free"] = rest;
    if (!email || !password) fail("Usage: add <email> <password> [free|pro]");
    if (!isPlanId(plan)) fail(`Unknown plan "${plan}".`);
    if (db.userByEmail(email.toLowerCase())) fail(`${email} already has an account.`);
    db.createUser(email.toLowerCase(), await hashPassword(password), plan as "free" | "pro");
    console.log(`Added ${email} on the ${plan} plan.`);
    break;
  }
  case "plan": {
    const [plan] = rest;
    if (!email || !plan || !isPlanId(plan)) fail("Usage: plan <email> <free|pro>");
    if (!db.setPlan(email.toLowerCase(), plan as "free" | "pro")) fail(`No account for ${email}.`);
    console.log(`${email} is now on the ${plan} plan.`);
    break;
  }
  case "remove":
    if (!email || !db.removeUser(email.toLowerCase())) fail(`No account for ${email}.`);
    console.log(`Removed ${email} and their sessions and usage.`);
    break;
  default:
    fail("Commands: users | add <email> <password> [plan] | plan <email> <plan> | remove <email>");
}
