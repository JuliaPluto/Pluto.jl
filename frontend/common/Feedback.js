import { request_signal } from "./NetworkAccess.js"

const add_feedback = async ({ feedback, timestamp, email }) => {
    const response = await fetch("./network/feedback", {
        signal: request_signal(),
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ fields: {
            feedback: { stringValue: feedback },
            timestamp: { integerValue: String(timestamp) },
            email: { stringValue: email },
        } }),
    })
    if (!response.ok) throw new Error((await response.json()).error)
}

export const init_feedback = async () => {
    try {
        const feedbackform = document.querySelector("form#feedback")
        if (feedbackform == null) return
        feedbackform.addEventListener("submit", async (e) => {
            const email = prompt("Would you like us to contact you?\n\nEmail: (leave blank to stay anonymous 👀)")

            e.preventDefault()

            try {
                const feedback = String(new FormData(e.target).get("opinion"))
                if (feedback.length < 4) return

                await add_feedback({ feedback, timestamp: Date.now(), email: email ?? "" })
                let message = "Submitted. Thank you for your feedback! 💕"
                console.log(message)
                alert(message)
                // @ts-ignore
                feedbackform.querySelector("#opinion").value = ""
            } catch (error) {
                console.error(error)
                alert("Pluto could not confirm delivery of your feedback. Check your connection or try again later.")
            }
        })
    } catch (error) {
        console.error("Something went wrong loading the feedback form:", error)
        // @ts-ignore
        document.querySelector("form#feedback").style.opacity = 0
        for (let char of "Oh noooooooooooooooooo...") {
            // @ts-ignore
            document.querySelector("form#feedback input").value += char
            await new Promise((resolve) => setTimeout(resolve, 200))
        }
    }
}
