const express = require("express");
const cors = require("cors");
const dotenv = require("dotenv");
const PORT = process.env.PORT || 5000;
dotenv.config();
const app = express();
const stripe = require('stripe')(process.env.PAYMENT_GATWAY_KEY);
const { MongoClient, ServerApiVersion, ObjectId } = require('mongodb');
const admin = require("firebase-admin");

// middleware
app.use(cors());
app.use(express.json());


const decodedKey = Buffer.from(process.env.FB_SERVICE_KEY, 'base64').toString('utf8')
const serviceAccount = JSON.parse(decodedKey)

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});


const uri = `mongodb+srv://${process.env.DB_USER}:${process.env.DB_PASS}@cluster0.a2iwzfm.mongodb.net/?retryWrites=true&w=majority&appName=Cluster0`;

console.log(uri);
// Create a MongoClient with a MongoClientOptions object to set the Stable API version
const client = new MongoClient(uri, {
    serverApi: {
        version: ServerApiVersion.v1,
        strict: true,
        deprecationErrors: true,
    }
});

async function run() {
    try {
        // Connect the client to the server	(optional starting in v4.7)


        const medicineCollection = client.db("medicineDB").collection("medicines");
        const cartsCollection = client.db("medicineDB").collection("carts");
        const paymentCollection = client.db("medicineDB").collection("payments");
        const userCollection = client.db("medicineDB").collection("users");
        const prescriptionCollection = client.db("medicineDB").collection("prescriptions");

        const verifyFBToken = async (req, res, next) => {
            const authHeader = req.headers.authorization;

            if (!authHeader || !authHeader.startsWith("Bearer ")) {
                return res.status(401).json({ message: "Unauthorized: No token" });
            }

            const idToken = authHeader.split(" ")[1];

            if (!idToken) {
                return res.status(401).json({ message: "Unauthorized: No token" });
            }

            // verified 
            try {
                const decodedToken = await admin.auth().verifyIdToken(idToken);
                req.user = decodedToken;
                next();
            } catch (error) {
                return res.status(403).json({ message: "Forbidden: Invalid token" });
            }
        }

        //

        const verifyAdmin = async (req, res, next) => {
            const email = req.user.email;
            const query = { email };
            const user = await userCollection.findOne(query);
            if (!user || user.role !== 'admin') {
                return res.status(403).json({ message: "Forbidden: access" });
            }
            next();
        }

        // prescription APIs

        // 1. User: Upload Prescription API
        app.post("/prescriptions", async (req, res) => {
            console.log("Get Prescription");
            try {
                const prescription = {
                    ...req.body,
                    status: "pending",
                    medicines: [], // এডমিন পরে অ্যাড করবে
                    createdAt: new Date()
                };
                const result = await prescriptionCollection.insertOne(prescription);
                res.send(result);
            } catch (err) {
                res.status(500).send({ message: err.message });
            }
        });

        // GET ALL pRESCRIPTION

        app.get("/prescriptions/pending", verifyFBToken, verifyAdmin, async (req, res) => {
            const result = await prescriptionCollection.find({ status: "pending" }).toArray();
            res.send(result);
        });

        // 2. User: Get My Prescriptions (User Dashboard)
        app.get("/prescriptions/user/:email", verifyFBToken, async (req, res) => {
            const email = req.params.email;
            const result = await prescriptionCollection.find({ userEmail: email }).toArray();
            res.send(result);
        });

        // 3. Admin: Get ALL Prescriptions (Admin Dashboard)
        app.get("/prescriptions/admin", verifyFBToken, verifyAdmin, async (req, res) => {
            const result = await prescriptionCollection.find().sort({ createdAt: -1 }).toArray();
            res.send(result);
        });


        // 3. Admin: Update Prescription (Add Medicines & Confirm)
        app.patch("/prescriptions/:id/update", verifyFBToken, verifyAdmin, async (req, res) => {
            const id = req.params.id;
            const { medicines, status } = req.body; // medicines হবে একটা array of objects

            const filter = { _id: new ObjectId(id) };
            const updateDoc = {
                $set: {
                    medicines: medicines, // এডমিন ঔষধের লিস্ট দিয়ে দিবে
                    status: status // 'confirmed'
                }
            };
            const result = await prescriptionCollection.updateOne(filter, updateDoc);
            res.send(result);
        });


        // GET /users/search?email=gmail
        app.get("/users/search", async (req, res) => {
            try {
                const searchEmail = req.query.email || ""; // empty string if not provided

                // regex query (case insensitive)
                const query = searchEmail
                    ? { email: { $regex: searchEmail, $options: "i" } }
                    : {}; // no filter, return all users

                const users = await userCollection.find(query).toArray();
                res.send(users);
            } catch (err) {
                res.status(500).json({ message: "Failed to search users", error: err.message });
            }
        });


        //

        // Get user role by email
        app.get("/users/role/:email", async (req, res) => {
            try {
                const email = req.params.email;
                const user = await userCollection.findOne({ email });

                if (!user) {
                    return res.status(404).send({ success: false, message: "User not found" });
                }

                res.send({
                    success: true,
                    email: user.email,
                    role: user.role || "user", // user, admin, seller
                });
            } catch (error) {
                res.status(500).send({ success: false, message: error.message });
            }
        });


        // PATCH /users/:id/role
        app.patch("/users/:id/role", verifyFBToken, async (req, res) => {
            try {
                const userId = req.params.id;
                const { role } = req.body; // নতুন role, যেমন: "user" বা "seller"

                if (!role) {
                    return res.status(400).json({ message: "Role is required" });
                }

                const result = await userCollection.updateOne(
                    { _id: new ObjectId(userId) },
                    { $set: { role } }
                );

                if (result.modifiedCount > 0) {
                    res.send({ success: true, message: `User role updated to ${role}` });
                } else {
                    res.send({ success: false, message: "No changes made" });
                }
            } catch (err) {
                res.status(500).json({ success: false, message: "Failed to update role", error: err.message });
            }
        });



        //user 
        app.post('/users', async (req, res) => {
            const email = req.body.email;
            const existUser = await userCollection.findOne({ email })

            if (existUser) {
                return res.send({
                    success: true,
                    message: "User already exists",
                    inserted: false,
                });
            }

            const user = req.body;
            const result = await userCollection.insertOne(user)
            res.send(result)
        })

        //update user 

        app.put("/users/email/:email", async (req, res) => {
            try {
                const email = req.params.email;
                const { name, profilePic } = req.body;

                const result = await userCollection.updateOne(
                    { email: email },
                    { $set: { name, profilePic } }
                );

                res.send(result);
            } catch (error) {
                console.error("Update error:", error);
                res.status(500).send({ message: "Internal Server Error", error });
            }
        });


        //medicine



        // 1. Get Unique Categories (Must be BEFORE /medici3nes/:id)
        // app.get("/medicines/categories", async (req, res) => {
        //     try {
        //         const categories = await medicineCollection.distinct("category");
        //         res.send(categories);
        //         console.log(categories);
        //         console.log("object");
        //     } catch (err) {
        //         res.status(500).send({ error: "Failed to fetch categories" });
        //     }
        // });

        // 2. GET all medicines & Search Functionality (This replaces ALL old GET /medicines)
        app.get("/medicines", async (req, res) => {
            try {
                const { search } = req.query;

                // Console log দেখার জন্য (VS Code Terminal এ দেখবে)
                console.log("Search API Hit! Search term:", search);

                let query = {};
                if (search) {
                    query = {
                        itemName: { $regex: search, $options: "i" } // Case insensitive search
                    };
                }

                const medicines = await medicineCollection.find(query).toArray();
                res.send(medicines);
            } catch (err) {
                console.error("Error in GET /medicines:", err);
                res.status(500).send({ error: "Failed to fetch medicines" });
            }
        });


        app.get("/medicines/:id", async (req, res) => {
            try {
                const id = req.params.id;
                const medicine = await medicineCollection.findOne({ _id: new ObjectId(id) });
                res.send(medicine);
            } catch (err) {
                res.status(500).send({ success: false, message: err.message });
            }
        });


        app.post("/medicines", verifyFBToken, async (req, res) => {
            try {
                const newMedicine = {
                    ...req.body,
                    sellerEmail: req.user.email,  // logged in seller
                    createdAt: new Date(),
                };

                const result = await medicineCollection.insertOne(newMedicine);

                res.send({ success: true, message: "Medicine added", medicineId: result.insertedId });
            } catch (err) {
                res.status(500).send({ success: false, message: err.message });
            }
        });

        // PATCH medicine (update)
        app.patch("/medicines/:id", async (req, res) => {
            try {
                const id = req.params.id;
                const updateData = { ...req.body };


                delete updateData._id;


                const result = await medicineCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: updateData }
                );

                if (result.matchedCount === 0) {
                    return res.status(404).send({ message: "Medicine not found" });
                }

                const updatedMedicine = await medicineCollection.findOne({ _id: new ObjectId(id) });
                res.send(updatedMedicine);
            } catch (err) {
                res.status(500).send({ error: "Failed to update medicine", message: err.message });
            }
        });



        // DELETE a medicine
        app.delete("/medicines/:id", verifyFBToken, async (req, res) => {
            try {
                const id = req.params.id;
                const result = await medicineCollection.deleteOne({ _id: new ObjectId(id) });

                if (result.deletedCount > 0) {
                    res.send({ success: true, message: "Medicine deleted" });
                } else {
                    res.status(404).send({ success: false, message: "Medicine not found" });
                }
            } catch (err) {
                res.status(500).send({ success: false, message: err.message });
            }
        });


        // add to cart
        app.post("/carts", async (req, res) => {
            try {
                const cartItem = req.body; // {userEmail, medicineId, quantity: 1}
                cartItem.status = "pending";
                const result = await cartsCollection.insertOne(cartItem);
                res.send(result);
            } catch (err) {
                res.status(500).send({ error: "Failed to add to cart" });
            }
        });

        app.get("/carts", async (req, res) => {
            try {
                const email = req.query.userEmail;
                const query = { userEmail: email };
                const carts = await cartsCollection.find(query).toArray();
                res.send(carts);
            } catch (err) {
                res.status(500).send({ error: "Failed to fetch cart" });
            }
        });

        app.get("/carts/:id", async (req, res) => {
            try {
                const id = req.params.id;

                // Validation: Check koro ID ta valid MongoDB ObjectId kina
                if (!ObjectId.isValid(id)) {
                    return res.status(400).send({
                        success: false,
                        message: "Invalid Product ID format"
                    });
                }

                // Sudhu oi specific item ta khuje ber koro
                const cartItem = await cartsCollection.findOne({ _id: new ObjectId(id) });

                if (!cartItem) {
                    return res.status(404).send({
                        success: false,
                        message: "Medicine not found in cart"
                    });
                }

                res.send(cartItem);
            } catch (err) {
                res.status(500).send({ success: false, error: err.message });
            }
        });


        // Cart Page Work 
        // PATCH: update quantity
        app.patch("/carts/:id", async (req, res) => {
            try {
                const id = req.params.id;
                const { quantity } = req.body;
                const result = await cartsCollection.updateOne(
                    { _id: new ObjectId(id) },
                    { $set: { quantity } }
                );
                res.send(result);
            } catch (err) {
                res.status(500).send({ error: "Failed to update quantity" });
            }
        });

        // DELETE single cart item
        app.delete("/carts/:id", async (req, res) => {
            try {
                const id = req.params.id;
                const result = await cartsCollection.deleteOne({ _id: new ObjectId(id) });
                res.send(result);
            } catch (err) {
                res.status(500).send({ error: "Failed to delete cart item" });
            }
        });

        // DELETE all cart items for a user (clear cart)
        app.delete("/carts/user/:email", async (req, res) => {
            try {
                const email = req.params.email;
                const result = await cartsCollection.deleteMany({ userEmail: email });
                res.send(result);
            } catch (err) {
                res.status(500).send({ error: "Failed to clear cart" });
            }
        });

        // category page 
        // GET medicines by category
        // app.get("/medicines/category/:category", async (req, res) => {
        //     try {
        //         const category = req.params.category; // e.g., Tablet, Syrup
        //         const medicines = await medicineCollection.find({ category }).toArray();
        //         res.send(medicines);
        //     } catch (err) {
        //         res.status(500).send({ error: "Failed to fetch medicines by category" });
        //     }
        // });


        //admin control manage Medicine 

        //
        // Seller Payment History API
        app.get("/payments/seller/:email", async (req, res) => {
            try {
                const sellerEmail = req.params.email;
                const payments = await paymentCollection
                    .find({ sellerEmail })
                    .sort({ createdAt: -1 })
                    .toArray();

                res.send({
                    success: true,
                    count: payments.length,
                    data: payments,
                });
            } catch (err) {
                res.status(500).send({
                    success: false,
                    message: "Failed to fetch seller payments",
                    error: err.message,
                });
            }
        });







        // invoice page 

        // GET single payment by paymentId
        app.get("/payments/:id", async (req, res) => {
            try {
                const id = req.params.id;
                const payment = await paymentCollection.findOne({ _id: new ObjectId(id) });

                res.send({ success: true, data: payment });
            } catch (err) {
                res.status(500).send({ success: false, message: err.message });
            }
        });


        //

        // GET all payment history (admin)
        // GET user payment history (by query)
        app.get("/payments", async (req, res) => {
            try {
                const email = req.query.email;
                let query = {};

                if (email) {
                    query = { finalEmail: email };
                }

                const payments = await paymentCollection.find(query).toArray();

                res.send({
                    success: true,
                    data: payments,
                });
            } catch (error) {
                res.status(500).send({
                    success: false,
                    message: "Failed to fetch payments",
                    error: error.message,
                });
            }
        });

        // PATCH accept payment
        app.patch("/payments/:id/accept", async (req, res) => {
            try {
                const id = req.params.id;
                const result = await paymentCollection.updateOne(
                    { _id: new ObjectId(id), status: "pending" },
                    { $set: { status: "paid" } }
                );

                if (result.matchedCount === 0) {
                    return res
                        .status(404)
                        .send({ message: "Payment not found or already paid" });
                }

                const updatedPayment = await paymentCollection.findOne({
                    _id: new ObjectId(id),
                });
                res.send({ success: true, payment: updatedPayment });
            } catch (err) {
                res.status(500).send({ error: "Failed to update payment" });
            }
        });




        // POST payment (mark parcel paid + save history)
        app.post("/payments", async (req, res) => {
            try {
                const { cartId, userEmail, priceTk, sellerEmail, transactionId } = req.body;

                // 1. Update cart status to 'paid'
                const query = { _id: new ObjectId(cartId) };
                await cartsCollection.updateOne(
                    query,
                    { $set: { status: "paid" } }
                );

                // 2. Save payment history
                const paymentDoc = {
                    medicineId: new ObjectId(cartId),
                    finalEmail: userEmail, // Use userEmail from body
                    sellerEmail,
                    priceTk,
                    transactionId,
                    status: "success",
                    createdAt: new Date(),
                };

                const paymentResult = await paymentCollection.insertOne(paymentDoc);

                res.send({
                    success: true,
                    insertedId: paymentResult.insertedId,
                });
            } catch (error) {
                console.error("Payment Save Error:", error.message);
                res.status(500).send({ success: false, error: error.message });
            }
        });

        app.post('/create-payment-intent', async (req, res) => {
            try {
                const { amountCents } = req.body;

                // Amount check and Integer conversion
                const finalAmount = parseInt(Math.round(amountCents));

                if (!finalAmount || finalAmount < 50) {
                    return res.status(400).json({ error: "Amount must be at least 50 cents" });
                }

                const paymentIntent = await stripe.paymentIntents.create({
                    amount: finalAmount,
                    currency: 'usd',
                    payment_method_types: ['card'],
                });

                res.json({ clientSecret: paymentIntent.client_secret });
            } catch (err) {
                console.error("Stripe Error:", err.message);
                res.status(500).json({ error: err.message });
            }
        });



        // Send a ping to confirm a successful connection
        // await client.db("admin").command({ ping: 1 });
        // console.log("Pinged your deployment. You successfully connected to MongoDB!");
    } finally {
        // Ensures that the client will close when you finish/error
        // await client.close();
    }
}
run().catch(console.dir);


// test route
app.get("/", (req, res) => {
    res.send("Multi-Vendor Medicine E-commerce Backend Running 🚀");
});

// server listen

app.listen(PORT, () => {
    console.log(`✅ Server is running on port ${PORT}`);
});

