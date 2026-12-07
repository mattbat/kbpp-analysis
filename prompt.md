# Kicking Bird Pickle Plaza Membership Analysis

## Purpose
A tool to analyze the predicted cost of my family's year playing pickleball and determine the best membership plan to purchase

## Behavior
- My pickleball center is transitioning to a pay system (it's currently been free)
- I want to analyze their new membership options to determine the best for my family
- The new options are listed here: https://www.kickingbirdpickleplaza.com/join.  Study this info.  You'll see that there are options for indoor and outdoor, pay as you go, membership with discounted rates, all you can play, couple rates, and children add on rates
- I want a tool where I can estimate the least, likely and most times that I will use the following services in a year: open play, events, court hours, % of indoor play.  I should be able to select this individually for 2 adults and 2 kids.
- Generate a PERT distribution for each parameter
- Give the the ability to run a monte carlo simulation to simulate my year up to 10,000 times
- For each yearly result, price it against the plan options and determine the most economical plan
- Based on the simulation results, give me an analysis that shows the best plan for me to pick most of the time based on my inputs
- My family will be eligible for the couple discount and the child add ons so make sure those are accounted for

## Tool
- I think a web based tool is the easiest
- Ensure formatting looks good on a laptop screen and a mobile screen
- I don't need a full pwa
- Write tests to ensure that the tool works properly and incorporate this into gitlab ci/cd
- This will be another tool hosted in gitlab pages and served from mattbat.com
- Show your work (maybe in a collapsed area)  Show the graph of the monte carlo results.  Show the best plans to pick based on teh percentage of times they were the cheapest.
- Give additional analysis or nuance that you think would help influence my decision
